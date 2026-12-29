import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { blankBetween, collectFiles, cssRules, elementBodies, isSystemFile, stripUrls, loadRules, main, PACKAGE_DIR, parseAttributes, validatePaths, validateSource } from '../validate.mjs';

const rules = loadRules();
const REPO = resolve(PACKAGE_DIR, '../..');
const rulesOf = (text, file) => validateSource(text, file, rules).map(f => `${f.line}:${f.rule}`);
const temps = [];
after(() => temps.forEach(dir => rmSync(dir, { recursive: true, force: true })));

describe('validator rules', () => {
  it('flags raw colour literals in CSS, HTML and scripts, but not in comments, URLs or ids', () => {
    assert.deepEqual(rulesOf('/* #fff */\n.a { color: #ff0000; }\n.b { background: oklch(0.5 0.1 20); }\n#bad { color: var(--ob-color-text); }\n.c { background: url(img.svg#abc); }', 'x.css'),
      ['2:raw-colour', '3:raw-colour']);
    assert.deepEqual(rulesOf('.a { border-color: rgba(0,0,0,.1) }\n.b { --brand: hsl(10 50% 50%) }', 'x.css'), ['1:raw-colour', '2:raw-colour']);
    assert.deepEqual(rulesOf('<a href="#feed">x</a>\n<p style="color: #123">x</p>\n<svg fill="rgb(1 2 3)"></svg>\n<style>.x { color: lab(50 10 10) }</style>', 'x.html'),
      ['2:raw-colour', '3:raw-colour', '4:raw-colour']);
    assert.deepEqual(rulesOf("const a = '#abc';\nconst b = 'https://x.test/#cafe'; // #fff\nconst c = `color: #fafafa`;\nconst d = 'rgb(0 0 0)';", 'x.ts'),
      ['1:raw-colour', '3:raw-colour', '4:raw-colour']);
    assert.deepEqual(rulesOf('<!-- #fff --><script>const x = "#000";</script>', 'x.html'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('.a { color: var(--ob-color-text); background: color-mix(in oklch, var(--ob-color-accent) 10%, transparent); }', 'ok.css'), []);
  });

  it('flags ob- classes that are not in the manifest', () => {
    assert.deepEqual(rulesOf('.ob-made-up { padding: 0 }\n.ob-card { padding: 0 }', 'x.css'), ['1:unknown-class']);
    assert.deepEqual(rulesOf('<div class="ob-card ob-cardx">\n<div class="product-card">', 'x.html'), ['1:unknown-class']);
    assert.deepEqual(rulesOf("<div className=\"ob-nope\" />\nel.classList.add('ob-other');\nconst k = 'ob-theme';\nconst t = `ob-button--${v}`;", 'x.tsx'),
      ['1:unknown-class', '2:unknown-class']);
  });

  it('flags unknown tokens', () => {
    assert.deepEqual(rulesOf('.a { color: var(--ob-color-nope); gap: var(--ob-space-4); }', 'x.css'), ['1:unknown-token']);
    assert.deepEqual(rulesOf("const s = { color: 'var(--ob-colour-text)' };", 'x.jsx'), ['1:unknown-token']);
  });

  it('flags underlined links and buttons only', () => {
    assert.deepEqual(rulesOf('a:hover { text-decoration: underline }\n.btn { text-decoration-line: underline }\np { text-decoration: underline }\nnav a { text-decoration: none }', 'x.css'),
      ['1:underline', '2:underline']);
    assert.deepEqual(rulesOf('<a href="#x" style="text-decoration: underline">x</a>\n<span style="text-decoration: underline">x</span>', 'x.html'), ['1:underline']);
    assert.deepEqual(rulesOf("<a href='/x' style={{ textDecoration: 'underline' }}>x</a>", 'x.tsx'), ['1:underline']);
  });

  it('flags hand-rolled select arrows', () => {
    assert.deepEqual(rulesOf('.filters select { appearance: none }\n.other { -webkit-appearance: none }', 'x.css'), ['1:select-arrow']);
    assert.deepEqual(rulesOf('<select style="appearance:none"></select>', 'x.html'), ['1:select-arrow']);
    assert.deepEqual(rulesOf("<select style={{ appearance: 'none' }} />", 'x.tsx'), ['1:select-arrow']);
  });

  it('flags components used without their required attributes', () => {
    assert.deepEqual(rulesOf('<button class="ob-button">x</button>\n<button type="button" class="ob-button ob-button--icon">x</button>\n<div class="ob-table-scroll"></div>\n<div class="ob-segmented"></div>', 'x.html'),
      ['1:missing-attribute', '2:missing-attribute', '3:missing-attribute', '4:missing-attribute']);
    assert.deepEqual(rulesOf('<a class="ob-button ob-button--primary" href="/x">Go</a>', 'x.html'), []);
    assert.deepEqual(rulesOf('<div className="ob-table-scroll" role="region" tabIndex={0} aria-label="Data" />', 'x.tsx'), []);
  });

  it('parses CSS rules and attributes', () => {
    assert.deepEqual(cssRules('@media (x) { .a { color: red } } .b{}').map(r => r.selector), ['.a', '.b']);
    const attrs = parseAttributes(' class="a b" disabled data-x=\'1\' onClick={() => go({ a: 1 })}');
    assert.equal(attrs.get('class'), 'a b');
    assert.equal(attrs.get('disabled'), '');
    assert.equal(attrs.get('data-x'), '1');
    assert.ok(attrs.has('onclick'));
  });

  it('handles unterminated comments, spaced end tags and hostile input in linear time', () => {
    assert.equal(blankBetween('a/*b*/c/*d', '/*', '*/'), 'a     c   ');
    assert.equal(stripUrls('x url( "a)b" ) y URL(c) z url(d'), 'x              y        z      ');
    assert.deepEqual(elementBodies('<scripts>x</scripts><SCRIPT type="module">y</script >', 'script'), [{ offset: 42, content: 'y' }]);
    assert.deepEqual(elementBodies('<script', 'script'), []);
    assert.deepEqual(rulesOf('<script>const a = "#123456";</script >\n<p>#fff</p>', 'x.html'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<style>.a { color: #000 }</style\n>', 'x.html'), ['1:raw-colour']);
    const started = performance.now();
    validateSource('/*'.concat('a/*'.repeat(50000)), 'x.css', rules);
    validateSource('<!--'.repeat(50000), 'x.html', rules);
    validateSource('/*'.concat('a/*'.repeat(50000)), 'x.js', rules);
    validateSource('classList.add(('.repeat(50000), 'x.js', rules);
    validateSource(`.a { b: ${'url('.repeat(40000)} }`, 'x.css', rules);
    validateSource(`<div class${' '.repeat(50000)}`, 'x.html', rules);
    validateSource('<a "'.repeat(20000), 'x.html', rules);
    validateSource('<a b={'.repeat(20000), 'x.tsx', rules);
    assert.ok(performance.now() - started < 2000, 'validator must stay fast on hostile input');
  });

  it('ignores unknown file types', () => {
    assert.deepEqual(validateSource('color: #fff', 'notes.md', rules), []);
  });
});

describe('validator files and command', () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'ob-validate-'));
    temps.push(dir);
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'node_modules', 'lib'), { recursive: true });
    writeFileSync(join(dir, 'src', 'app.css'), '.a { color: #000; }\n');
    writeFileSync(join(dir, 'src', 'app.test.js'), "const c = '#000';\n");
    writeFileSync(join(dir, 'src', 'notes.md'), '#000\n');
    writeFileSync(join(dir, 'node_modules', 'lib', 'x.css'), '.a { color: #000; }\n');
    return dir;
  }

  it('walks folders, skipping dependencies, tests and the design system itself', () => {
    const dir = fixture();
    assert.deepEqual(collectFiles([dir]).map(f => f.slice(dir.length)), ['/src/app.css']);
    assert.equal(isSystemFile(join(PACKAGE_DIR, 'dist/design-system.css')), true);
    assert.equal(isSystemFile(join(PACKAGE_DIR, 'demo/index.html')), false);
    assert.equal(isSystemFile(join(REPO, 'products/x.css')), false);
    assert.deepEqual(validatePaths([join(PACKAGE_DIR, 'dist')]), []);
  });

  it('passes on this repository: products and the gallery', () => {
    assert.deepEqual(validatePaths([join(REPO, 'products'), join(PACKAGE_DIR, 'demo')]), []);
  });

  it('exits 1 with file:line output, 0 when clean, 2 on bad input', () => {
    const dir = fixture();
    const errors = [];
    const logs = [];
    const io = { log: m => logs.push(m), error: m => errors.push(m), cwd: dir };
    assert.equal(main(['src'], io), 1);
    assert.match(errors[0], /^src\/app\.css:1: raw-colour: /);
    assert.equal(main([join(PACKAGE_DIR, 'demo')], io), 0);
    assert.match(logs.at(-1), /passed/);
    assert.equal(main([], io), 2);
    assert.equal(main(['--help'], io), 0);
    assert.equal(main(['does-not-exist'], io), 2);
    assert.match(errors.at(-1), /^validate: /);
  });
});
