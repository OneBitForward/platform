// Package readings of new URL(), CSS url() and markup URLs, and the workspace scope (security gate, PR 17
// final verification: g9, g11 and an unscoped product name).

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { checkRepo, repoScope } from '../boundaries.mjs';
import { cleanup, fixture, SCRIPTS, TURBO } from './helpers.mjs';

after(cleanup);

const product = (name, scope, extra = {}) => ({ name, version: '0.0.0', studio: { type: 'product', scope }, scripts: SCRIPTS, ...extra });
const A = product('@onebitforward/a', 'a');
const AD = product('@onebitforward/a', 'a', { dependencies: { '@onebitforward/b': '*' } });

/** products a and b in a repository whose root is @onebitforward/r; b exports '.' only. */
function repo(files = {}, { a = A, b = product('@onebitforward/b', 'b', { exports: { '.': './src/index.mjs' } }), root = '@onebitforward/r' } = {}) {
  return fixture({
    'package.json': { name: root, private: true, workspaces: ['packages/*', 'products/*'] },
    'turbo.json': TURBO,
    'products/a/README.md': '# a\n',
    'products/b/README.md': '# b\n',
    'products/a/package.json': a,
    'products/b/package.json': b,
    'products/b/src/index.mjs': 'export {};\n',
    'products/b/src/w.js': 'postMessage("from b");\n',
    'products/b/src/x.css': '.x{}\n',
    'products/a/src/w.js': '\n',
    ...files,
  });
}
const found = root => checkRepo(root).problems.map(p => `${p.file}:${p.rule}`);
const expect = (root, file, rule) => {
  const got = found(root);
  assert.ok(got.includes(`${file}:${rule}`), `expected ${file}:${rule}, got ${JSON.stringify(got)}`);
};
const clean = root => assert.deepEqual(found(root), []);
const JS = 'products/a/src/m.mjs';
const CSS = 'products/a/src/i.css';
const HTML = 'products/a/src/i.html';

describe('new URL(spec, import.meta.url) takes only ./ and ../ (F1)', () => {
  it('refuses a package name, also as a worker, shared worker, service worker or worklet argument (g9, g11)', () => {
    const cases = [
      'export const u = new URL("@onebitforward/b/src/w.js", import.meta.url);\n', // g9 url_scoped
      'new Worker(new URL("@onebitforward/b/src/w.js", import.meta.url), { type: "module" });\n', // g9 worker_scoped
      'export const u = new URL("@acme/z/w.js", import.meta.url);\n', // g9 url_other_scope
      'new Worker(new URL("@onebitforward/b", import.meta.url), { type: "module" });\n', // g11 worker_bare_name
      'navigator.serviceWorker.register(new URL("@onebitforward/b", import.meta.url));\n', // g11 sw_bare_name
      'new SharedWorker(new URL("@onebitforward/b/src/index.mjs", import.meta.url), { type: "module" });\n', // g11 shared_worker
      'CSS.paintWorklet.addModule(new URL("@onebitforward/b", import.meta.url));\n',
      'new Worker(new URL("b/src/w.js", import.meta.url));\n',
      'new Worker(new URL("w.js", import.meta.url));\n',
      'new URL("react", import.meta.url);\n',
      'new URL("@OneBitForward/b", import.meta.url);\n',
      'new URL("https://x.test/w.js", import.meta.url);\n',
      'new URL(".", import.meta.url);\n',
      'new URL("", import.meta.url);\n',
    ];
    for (const src of cases) expect(repo({ [JS]: src }), JS, 'non-literal-import');
  });
  it('refuses a package name even when it is a declared dependency (g9 worker_scoped_dep)', () => {
    const root = repo({ [JS]: 'new Worker(new URL("@onebitforward/b/src/w.js", import.meta.url), { type: "module" });\n' }, { a: AD });
    const got = checkRepo(root).problems.filter(p => p.file === JS);
    assert.deepEqual(got.map(p => p.rule), ['non-literal-import']);
    assert.match(got[0].message, /write \.\/ or \.\.\//);
  });
  it('keeps ./ and ../ forms, with ? and # suffixes, and other bases unchanged (g11 worker_rel_ok)', () => {
    clean(repo({ [JS]: [
      'new Worker(new URL("./w.js", import.meta.url), { type: "module" });',
      'new URL("./w.js?worker", import.meta.url);',
      'new URL("./w.js#x", import.meta.url);',
      'new URL("../src/w.js", import.meta.url);',
      'new URL("./a", location.href);',
      'new URL("a.png", location.href);',
      '',
    ].join('\n') }));
    expect(repo({ [JS]: 'new URL("../../b/src/w.js", import.meta.url);\n' }), JS, 'outside-project');
    expect(repo({ [JS]: 'new URL("../a", location.href);\n' }), JS, 'non-literal-import');
  });
});

describe('a workspace package name in CSS and markup URLs is a package (F2)', () => {
  it('scoped names: product-to-product with or without a declaration (g9)', () => {
    for (const a of [A, AD]) {
      expect(repo({ [CSS]: 'a{b:url("@onebitforward/b/x.css")}' }, { a }), CSS, 'product-to-product'); // css_url_scoped(_dep)
      expect(repo({ [HTML]: '<!doctype html><img src="@onebitforward/b/x.png" alt="">' }, { a }), HTML, 'product-to-product'); // html_img_scoped
      expect(repo({ [HTML]: '<!doctype html><script type="module" src="@onebitforward/b/src/w.js"></script>' }, { a }), HTML, 'product-to-product'); // html_script_scoped_dep
      expect(repo({ [HTML]: '<!doctype html><a href="@onebitforward/b/">b</a>' }, { a }), HTML, 'product-to-product');
    }
    expect(repo({ [CSS]: '@import "@onebitforward/b/x.css";' }, { a: AD }), CSS, 'product-to-product'); // css_imp_scoped_dep
    expect(repo({ [CSS]: 'a{b:url("@onebitforward/b/x.css?x")}' }), CSS, 'non-literal-import'); // css_url_scoped_q
    expect(repo({ [CSS]: 'a{b:url("@OneBitForward/b/x.css")}' }), CSS, 'case-variant');
  });
  it('an unscoped workspace name is read as a package too, and fails conformance', () => {
    const b = product('b', 'b', { exports: { '.': './src/index.mjs' } });
    const a = product('@onebitforward/a', 'a', { dependencies: { b: '*' } });
    for (const opts of [{ b }, { a, b }]) {
      const root = repo({
        [CSS]: 'a{b:url("b/src/x.css")}',
        'products/a/src/j.css': '@import "b/src/x.css";',
        [HTML]: '<!doctype html><img src="b/x.png" alt=""><a href="b/">b</a><a href="B/x.html">B</a>',
        [JS]: 'new Worker("b/src/w.js");\nnew URL("b/src/w.js", import.meta.url);\n',
      }, opts);
      const got = found(root);
      for (const want of [`${CSS}:product-to-product`, 'products/a/src/j.css:product-to-product', `${HTML}:product-to-product`, `${HTML}:case-variant`,
        `${JS}:product-to-product`, `${JS}:non-literal-import`, 'products/b/package.json:conformance']) {
        assert.ok(got.includes(want), `${want} in ${JSON.stringify(got)}`);
      }
    }
  });
  it('a folder that is not a workspace name keeps its relative reading', () => {
    clean(repo({ 'products/a/src/img/x.png': '', [CSS]: 'a{b:url("img/x.png")}', [HTML]: '<!doctype html><img src="img/x.png" alt=""><a href="img/">i</a>' }));
  });
});

describe('every workspace name carries the root package.json scope (F2)', () => {
  it('reads the scope from the root name, lower case only', () => {
    assert.equal(repoScope({ name: '@onebitforward/platform' }), '@onebitforward');
    for (const name of ['onebitforward-platform', '@OneBitForward/platform', '@onebitforward', '@/x', '@a/b/c', 42]) assert.equal(repoScope({ name }), null, String(name));
    assert.equal(repoScope(null), null);
  });
  it('refuses an unscoped root, another scope, a case variant, a name that is not the folder, and the root name', () => {
    expect(repo({}, { root: 'onebitforward-platform' }), 'package.json', 'conformance');
    expect(repo({}, { root: '@OneBitForward/r' }), 'package.json', 'conformance');
    for (const name of ['b', '@acme/b', '@OneBitForward/b', '@onebitforward/B', '@onebitforward/c', '@onebitforward/b/']) {
      expect(repo({}, { b: product(name, 'b') }), 'products/b/package.json', 'conformance');
    }
    expect(repo({}, { b: product('@acme/b', 'B') }), 'products/b/package.json', 'conformance'); // no valid studio.scope: the scope still counts
    expect(repo({ 'products/r/package.json': product('@onebitforward/r', 'r'), 'products/r/README.md': '# r\n' }), 'products/r/package.json', 'conformance');
    clean(repo());
  });
});
