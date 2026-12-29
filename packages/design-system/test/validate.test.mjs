import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import {
  blankBetween, collectFiles, decodeCssEscapes, elementBodies, FONT_HOSTS, fontService, hasDataUrl, urlHost, isDesignSystemPackage, isSystemFile, vendoredFiles, lineOf, lineStarts, loadRules, main, MAX_BYTES,
  parseAttributes, scanCss, scanScript, startTags, stripUrls, validatePaths, validateSource,
} from '../validate.mjs';

const rules = loadRules();
const REPO = resolve(PACKAGE_DIR, '../..');
const rulesOf = (text, file) => validateSource(text, file, rules).map(f => `${f.line}:${f.rule}`);
const temps = [];
after(() => temps.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ob-validate-'));
  temps.push(dir);
  return dir;
}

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

  it('catches the colour forms a regex used to miss', () => {
    // Hex in JS strings without a leading colon, and inside text.
    assert.deepEqual(rulesOf("const theme = { brand: '#ff5500', border: '1px solid #ccc' };", 'x.js'), ['1:raw-colour', '1:raw-colour']);
    // Multi-line template literals, including the part after an expression.
    assert.deepEqual(rulesOf('const css = `\n  .a {\n    padding: ${p};\n    color: #abcdef;\n  }`;', 'x.js'), ['4:raw-colour']);
    // "//" inside a string is not a comment.
    assert.deepEqual(rulesOf("const u = 'https://x.test'; const c = '#123456';", 'x.js'), ['1:raw-colour']);
    // Declarations directly inside at-rules.
    assert.deepEqual(rulesOf('@property --x { syntax: "<color>"; initial-value: #fff; inherits: false; }\n@font-face { font-family: X; color: red; }\n@page { background: rgb(0 0 0); }', 'x.css'),
      ['1:raw-colour', '2:raw-colour', '3:raw-colour']);
    // CSS escapes in values and property names.
    assert.deepEqual(rulesOf('.a { color: \\23 fff; }\n.b { colo\\72: red; }', 'x.css'), ['1:raw-colour', '2:raw-colour']);
    // Named colours, whole words, in colour properties only.
    assert.deepEqual(rulesOf('.a { color: red }\n.b { border: 1px solid Black }\n.c { box-shadow: 0 0 2px navy }\n.d { fill: white }', 'x.css'),
      ['1:raw-colour', '2:raw-colour', '3:raw-colour', '4:raw-colour']);
    assert.deepEqual(rulesOf('.a { color: transparent; background: currentColor; border-color: inherit; outline-color: initial }\n.b { font-family: Tan, serif; grid-area: red }\n.c { color: var(--ob-color-text); border: 1px solid var(--ob-color-border) }', 'x.css'), []);
    // SVG attributes and SCSS.
    assert.deepEqual(rulesOf('<svg><path fill="#000"/><path stroke="red"/><path fill="currentColor" stroke="none"/><path style="fill: blue"/></svg>', 'x.svg'), ['1:raw-colour', '1:raw-colour', '1:raw-colour']);
    assert.equal(validateSource('<svg>\n<path fill="#000"/>\n<path stroke="red"/>\n<path style="fill: blue"/></svg>', 'x.svg', rules).length, 3);
    assert.deepEqual(rulesOf('$brand: #f50;\n// .a { color: #000 }\n.a { color: $brand; @include tint(rgb(0 0 0)); }', 'x.scss'), ['1:raw-colour', '3:raw-colour']);
  });

  it('exempts only URL fragments assigned to href, xlink:href, xlinkHref or a JSX to= attribute in script code', () => {
    for (const file of ['x.js', 'x.ts', 'x.jsx', 'x.tsx', 'x.vue', 'x.svelte']) {
      assert.deepEqual(rulesOf('<a href="#feed">Feed</a>\n<a href={"#fff"} to={ "#abc" }>x</a>\n<use xlinkHref="#ob-icon-check" xlink:href=\'#icon\'/>\nconst link = { href: "#top" };\nel.href = "#fff";\n<Link to="#feed" />\n<Link\nto="#add" />', file), [], file);
      assert.deepEqual(rulesOf('<div data-c="#fff"/>\n<Box bg="#fff"/>\n<div title="#fff"/>\n<a href="#fff #000">x</a>\n<a href="#fff" title="#abc">x</a>\nconst c = "#fff";\nx.href == "#fff" ? a : b;\nconst t = { to: "rgb(0 0 0)" };', file),
        ['1:raw-colour', '2:raw-colour', '3:raw-colour', '4:raw-colour', '5:raw-colour', '6:raw-colour', '7:raw-colour', '8:raw-colour'], file);
    }
    assert.deepEqual(rulesOf('const linkto = "#fff";\nconst ahref = "#abc";\nconst a = href\n  = "#fed";', 'x.js'), ['1:raw-colour', '2:raw-colour', '4:raw-colour']);
  });

  it('does not exempt to: keys, variables, parameters or properties named to', () => {
    const cases = [
      ['object key', 'const g = { to: "#fff" };', 1],
      ['multi-line gradient config', 'const gradient = {\n  from: "indigo",\n  to: "#ec8c69",\n};', 3],
      ['variable', 'const to = "#fff";', 1],
      ['default parameter', 'function grad(from = "red", to = "#fff") {}', 1],
      ['destructuring default', 'const { to = "#ffffff" } = opts;', 1],
      ['property assignment', 'stop.to = "#ffffff";', 1],
      ['comment between key and value', 'const g = { to: /* c */ "#fff" };', 1],
      ['template literal value', 'const g = { to: `#fff` };', 1],
      ['CRLF line endings', 'const g = {\r\n  from: "indigo",\r\n  to: "#ec8c69",\r\n};', 3],
      ['quoted key', 'const g = { "to": "#fff" };', 1],
      ['to with spaces before =', 'const x = <Link to = "#fff" />;', 1],
    ];
    for (const file of ['x.js', 'x.ts', 'x.tsx']) {
      for (const [label, text, line] of cases) assert.deepEqual(rulesOf(text, file), [`${line}:raw-colour`], `${file}: ${label}`);
    }
    // Still exempt: the JSX attribute forms.
    for (const text of ['<Link to="#feed" />', 'const a = <Link to={"#feed"} />;', '<Link className="x" to=\'#top\'>Top</Link>']) assert.deepEqual(rulesOf(text, 'x.tsx'), [], text);
  });

  it('flags data: URLs in CSS, style attributes and style elements, but not file URLs', () => {
    assert.deepEqual(rulesOf('.a { background: url("data:image/svg+xml,%3Csvg%3E") }\n.b { mask: url(data:image/png;base64,AAAA) }\n.c { background-image: image-set("data:image/png;base64,AA" 1x) }\n@font-face { font-family: X; src: url( \'data:font/woff2;base64,AA\' ) }\n.d { background: url(d\\61ta:image/png,x) }', 'x.css'),
      ['1:data-url', '2:data-url', '3:data-url', '4:data-url', '5:data-url']);
    assert.deepEqual(rulesOf('<div style="background: url(data:image/gif;base64,R0)"></div>\n<style>.x { cursor: url("data:image/png,x"), auto }</style>', 'x.html'), ['1:data-url', '2:data-url']);
    assert.deepEqual(rulesOf('.a { background: url("/img/a.svg"), url(masks/check.svg) }\n.b { content: "data: none" }\n.c { mask: var(--ob-mask-check, url("masks/check.svg")) }', 'x.css'), []);
  });

  it('flags fonts loaded from another origin, with a message that says how to self-host', () => {
    const css = [
      '@font-face { font-family: X; src: url(https://cdn.test/x.woff2) format("woff2"); }',
      '@font-face { src: url( "//cdn.test/x.woff2" ); }',
      "@font-face { src: local(X), url('HTTP://cdn.test/x.woff2'); }",
      '@layer product { @font-face { src: url(https://cdn.test/x.woff2); } }',
      '@media screen { @font-face { src: url(https://cdn.test/x.woff2); } }',
      '@font-face { src: url(\\2f\\2f cdn.test/x.woff2); }',
      '@font-face { src: url(ht\\\ntps://cdn.test/x.woff2); }',
      '@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap");',
      "@import 'https://fonts.bunny.net/css?family=inter';",
      '@import url(//use.typekit.net/abc.css);',
      '@import "https://FONTS.GOOGLEAPIS.COM/css2?family=Inter";',
    ];
    css.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.css'), ['1:remote-font'], `${i}: ${text}`));
    const [finding] = validateSource(css[0], 'x.css', rules);
    assert.match(finding.message, /another origin\. Self-host it: serve the design system's dist\/fonts\/ from your own origin and load the fonts stylesheet for your character/);
    assert.match(validateSource(css[7], 'x.css', rules)[0].message, /@import loads fonts from fonts\.googleapis\.com/);
    const html = [
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
      '<link rel="preload" as="font" type="font/woff2" href="https://cdn.test/a.woff2" crossorigin>',
      "<link rel=preload as=FONT href='//cdn.test/a.woff2' crossorigin>",
      '<style>@font-face { src: url(https://cdn.test/x.woff2) }</style>',
    ];
    html.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.html'), ['1:remote-font'], `${i}: ${text}`));
    assert.match(validateSource(html[0], 'x.html', rules)[0].message, /<link> loads from the font service fonts\.googleapis\.com/);
    assert.match(validateSource(html[2], 'x.html', rules)[0].message, /as="font"> points at another origin/);
    assert.deepEqual(rulesOf('export const Head = () => <link rel="stylesheet" href={"https://fonts.googleapis.com/css2?family=Inter"} />;', 'x.tsx'), ['1:remote-font']);
    assert.deepEqual(rulesOf('<template><link href="https://use.typekit.net/x.css" rel="stylesheet"></template>', 'x.vue'), ['1:remote-font']);
    // Self-hosted fonts and other remote assets are fine.
    const ok = [
      ['@font-face { font-family: Inter; src: url("fonts/inter-variable.woff2") format("woff2"), local(Inter); }\n@font-face { src: url(/static/x.woff2); }', 'x.css'],
      ['@import url("/design-system/fonts-inter.css");\n@import "https://example.test/theme.css";\n.a { background: url(https://img.test/a.png) }', 'x.css'],
      ['.a { src: url(https://cdn.test/x.woff2) }', 'x.css'],
      ['<link rel="stylesheet" href="/design-system/fonts.css">\n<link rel="preload" as="font" href="/design-system/fonts/inter-variable.woff2" crossorigin>\n<link rel="preload" as="image" href="https://img.test/a.png">\n<a href="https://fonts.google.com/specimen/Inter">Inter</a>', 'x.html'],
      ['<link rel="icon" href="favicon.svg">', 'x.html'],
    ];
    for (const [text, file] of ok) assert.deepEqual(rulesOf(text, file), [], text);
    assert.deepEqual(FONT_HOSTS.slice(0, 2), ['fonts.googleapis.com', 'fonts.gstatic.com']);
  });

  it('sees @font-face through an escaped or upper-case at-rule name', () => {
    const css = [
      String.raw`@font-\66 ace { src: url(https://cdn.example/a.woff2) }`,
      String.raw`@\66ont-face { src: url(https://cdn.example/a.woff2) }`,
      String.raw`@\000066ont-face { src: url(https://cdn.example/a.woff2) }`,
      '@FONT-FACE { src: url(https://cdn.example/a.woff2) }',
      '@font-\\66\nace { src: url(https://cdn.example/a.woff2) }',
      '@font-\\66\r\nace { src: url(https://cdn.example/a.woff2) }',
      '@font-\\66\tace { src: url(//cdn.example/a.woff2) }',
      String.raw`@\66\6f\6e\74-\66\61\63\65 { src: url(https://cdn.example/a.woff2) }`,
      String.raw`@media screen { @font-\66 ace { src: url(https://cdn.example/a.woff2) } }`,
    ];
    css.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.css').map(r => r.replace(/^\d+:/, '')), ['remote-font'], `${i}: ${JSON.stringify(text)}`));
    assert.deepEqual(rulesOf('<style>@font-\\66 ace { src: url(https://cdn.example/a.woff2) }</style>', 'x.html'), ['1:remote-font']);
    // A hex escape consumes exactly one whitespace, so "\66  ace" is "f ace", not font-face.
    assert.equal(decodeCssEscapes('@font-\\66  ace'), '@font-f ace');
    assert.deepEqual(rulesOf(String.raw`@font-\66  ace { src: url(https://cdn.example/a.woff2) }`, 'x.css'), []);
    assert.deepEqual(rulesOf(String.raw`@font-\66 ace { src: url(fonts/a.woff2) }`, 'x.css'), []);
    // Linear on 1 MB: many escaped at-rules, and one huge escaped prelude.
    for (const text of [String.raw`@font-\66 ace{src:url(fonts/a.woff2)}`.repeat(1024 * 1024 / 40), `@${'\\66 '.repeat(1024 * 1024 / 4)}{src:url(fonts/a.woff2)}`]) {
      const started = performance.now();
      validateSource(text, 'x.css', rules);
      assert.ok(performance.now() - started < 2000, `${Math.round(performance.now() - started)} ms`);
    }
  });

  it('reads percent-encoded host names as UTF-8, as a URL parser does', () => {
    assert.equal(urlHost('https://fonts%E3%80%82googleapis.com/css'), 'fonts.googleapis.com');
    assert.equal(urlHost('https://fonts.goo%C2%ADgleapis.com/css'), 'fonts.googleapis.com');
    assert.equal(urlHost('https://fonts%EF%BC%8Egoogleapis%2Ecom/'), 'fonts.googleapis.com');
    assert.equal(urlHost('https://%66onts.googleapis.com/'), 'fonts.googleapis.com');
    assert.equal(fontService('//fonts%E3%80%82gstatic.com/s/inter.woff2'), 'fonts.gstatic.com');
    // Broken UTF-8 becomes U+FFFD (non-fatal), never a throw and never a match.
    assert.equal(fontService('https://fonts%E3%80googleapis.com/'), undefined);
    assert.doesNotThrow(() => urlHost('https://%FF%FE%FD.test/'));
    assert.deepEqual(rulesOf('@import "https://fonts%E3%80%82googleapis.com/css2?family=Inter";', 'x.css'), ['1:remote-font']);
    assert.deepEqual(rulesOf('<link rel="stylesheet" href="https://fonts.goo%C2%ADgleapis.com/css">', 'x.html'), ['1:remote-font']);
    const started = performance.now();
    for (let i = 0; i < 2000; i += 1) urlHost(`https://${'%E3%80%82'.repeat(28)}x/`);
    urlHost(`https://${'%41'.repeat(1024 * 1024 / 3)}/`);
    assert.ok(performance.now() - started < 1000);
  });

  it('sees remote fonts through CSS escapes, HTML character references and backslashes used as slashes', () => {
    const css = [
      String.raw`@font-face { s\72 c: url(https://cdn.test/x.woff2); }`,
      String.raw`@font-face { \73 rc: url(//cdn.test/x.woff2); }`,
      String.raw`@font-face { src: url(https:\5c\5c cdn.test/x.woff2); }`,
      String.raw`@font-face { src: url("https:\\\\cdn.test/x.woff2"); }`,
      String.raw`@import url("https:\5c\5c fonts.googleapis.com/css2?family=Inter");`,
    ];
    css.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.css'), ['1:remote-font'], `${i}: ${text}`));
    assert.deepEqual(rulesOf(String.raw`@font-face { font-family: s\72 c; src: url(fonts/a.woff2); }`, 'x.css'), []);
    const html = [
      '<link rel="stylesheet" href="https:&#x2F;&#x2F;fonts.googleapis.com/css2?family=Inter">',
      '<link rel="stylesheet" href="https&colon;&sol;&sol;fonts.googleapis.com/css">',
      '<link rel="stylesheet" href="https:&#47;&#47;fonts.googleapis.com/css">',
      '<link rel="stylesheet" href="https:\\\\fonts.googleapis.com\\css">',
      '<link rel="stylesheet" href="https://fonts.goo&Tab;gleapis.com/css">',
      '<link rel="preload" as="f&#111;nt" href="//cdn.test/a.woff2" crossorigin>',
      '<link rel="preload" as="font" href="https:\\\\cdn.test/a.woff2" crossorigin>',
    ];
    html.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.html'), ['1:remote-font'], `${i}: ${text}`));
    assert.deepEqual(rulesOf('<link rel="preload" as="font" href="/fonts/a&amp;b.woff2" crossorigin>\n<link rel="icon" href="&#x2F;favicon.svg">', 'x.html'), []);
  });

  it('compares font services by exact host name, as a URL parser reads it', () => {
    const cases = [
      ['https://fonts.googleapis.com/css2', 'fonts.googleapis.com'],
      ['HTTPS://FONTS.GOOGLEAPIS.COM./css', 'fonts.googleapis.com'],
      ['//user:pw@fonts.gstatic.com:443/x', 'fonts.gstatic.com'],
      ['https:\\\\fonts.googleapis.com\\css', 'fonts.googleapis.com'],
      ['https:fonts.googleapis.com/css', 'fonts.googleapis.com'],
      ['https:/fonts.googleapis.com/css', 'fonts.googleapis.com'],
      ['https://fonts.goo\u00ADgleapis.com/css', 'fonts.googleapis.com'],
      ['https://fonts\u2060.googleapis.com/css', 'fonts.googleapis.com'],
      ['https://fonts.google\u200Bapis.com/css', 'fonts.googleapis.com'],
      ['https://fonts%2Egoogleapis.com/css', 'fonts.googleapis.com'],
      ['https://ｆｏｎｔｓ.googleapis.com/css', 'fonts.googleapis.com'],
      ['https://fonts\u3002googleapis.com/css', 'fonts.googleapis.com'],
      [' "https://fonts.bunny.net/x"', 'fonts.bunny.net'],
    ];
    for (const [url, host] of cases) assert.equal(fontService(url), host, url);
    for (const url of ['https://fonts.googleapis.com.evil.example/x.css', 'https://evil.example/fonts.googleapis.com', 'https://fonts.googleapis.com@evil.example/x',
      '/local?u=//fonts.googleapis.com', 'fonts/a.woff2', '/fonts.googleapis.com/x', '#//fonts.gstatic.com', 'https://xfonts.googleapis.com/']) {
      assert.equal(fontService(url), undefined, url);
    }
    assert.equal(urlHost('https://[::1]:8080/x'), '[::1]');
    assert.equal(urlHost('/same/origin'), null);
    // In markup and CSS: a look-alike host is not a font service, and a local URL that mentions one is fine.
    assert.deepEqual(rulesOf('<link rel="stylesheet" href="https://fonts.googleapis.com.evil.example/x.css">\n<link rel="stylesheet" href="/css?from=//fonts.googleapis.com">\n@import url("/x?//fonts.gstatic.com");', 'x.html'), []);
    assert.deepEqual(rulesOf('@import url("https://fonts.googleapis.com.evil.example/x.css");\n@import url("/x?u=//fonts.gstatic.com");', 'x.css'), []);
    assert.deepEqual(rulesOf('<link rel="stylesheet" href="https://fonts.goo&shy;gleapis.com/css">\n<link rel="preconnect" href="https://fonts.gstatic&NoBreak;.com">', 'x.html'), ['1:remote-font', '2:remote-font']);
    // Any other remote host in @font-face src is still reported by the general rule.
    for (const src of ['url(https://fonts.googleapis.com.evil.example/a.woff2)', 'url(https:\\\\evil.example/a.woff2)', 'url("https:evil.example/a.woff2")', 'url(HTTP:/evil.example/a)']) {
      assert.deepEqual(rulesOf(`@font-face { src: ${src}; }`, 'x.css'), ['1:remote-font'], src);
    }
    assert.deepEqual(rulesOf('<link rel="preload" as="font" href="https:evil.example/a.woff2" crossorigin>', 'x.html'), ['1:remote-font']);
  });

  it('says a preconnect or dns-prefetch connects to a font service', () => {
    const message = text => validateSource(text, 'x.html', rules).map(f => f.message)[0];
    assert.match(message('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'), /^<link rel="preconnect"> connects to the font service fonts\.gstatic\.com\. Self-hosted fonts need no connection/);
    assert.match(message('<link rel="dns-prefetch" href="//fonts.googleapis.com">'), /^<link rel="dns-prefetch"> connects to the font service fonts\.googleapis\.com/);
    assert.match(message('<link rel="stylesheet preconnect" href="https://use.typekit.net/x.css">'), /connects to the font service use\.typekit\.net/);
    assert.match(message('<link rel="stylesheet" href="https://use.typekit.net/x.css">'), /^<link> loads from the font service use\.typekit\.net/);
  });

  it('flags data: URLs in @import, image-set strings, line-continued schemes, JSX style objects and script strings', () => {
    const css = [
      '@import url(data:text/css,a{});',
      '@import "data:text/css,a{}";',
      "@import  'data:text/css,x' screen;",
      '@\\69mport url(data:x);',
      '.a { background: image-set(url(a.png) 1x, "data:x" 2x) }',
      '.a { background: -webkit-image-set(url(a.png) 1x, \'data:x\' 2x) }',
      '.a { background: url("da\\\nta:x") }',
      '.a { background: url(da\\\r\nta:x) }',
      '.a { background: url(/**/data:x) }',
      '.a { background: url(\n\t data:x) }',
    ];
    css.forEach((text, i) => assert.deepEqual(rulesOf(text, 'x.css'), ['1:data-url'], `${i}: ${text}`));
    assert.deepEqual(rulesOf('@import "data:text/css,a{}";', 'x.scss'), ['1:data-url']);
    assert.deepEqual(rulesOf('const a = <div style={{ backgroundImage: "url(data:x)" }} />;', 'x.tsx'), ['1:data-url']);
    assert.deepEqual(rulesOf('const a = <div style={{\n  maskImage: `url(data:image/svg+xml,x)`,\n}} />;', 'x.jsx'), ['2:data-url']);
    assert.deepEqual(rulesOf('el.style.background = "url(data:x)";\nconst s = \'image-set("data:x" 1x)\';\nconst t = "url(\\"data:x\\")";', 'x.js'), ['1:data-url', '2:data-url', '3:data-url']);
    assert.deepEqual(rulesOf('<div style={{ backgroundImage: "url(data:x)" }}></div>', 'x.html'), ['1:data-url']);
    assert.deepEqual(rulesOf('a.style.background = "url(\\x64ata:x)";\nb.style.background = "url(\\u0064ata:x)";\nc.style.background = `url(\\u{64}ata:x)`;\nd.style.background = "url(\\u{110000}x)";', 'x.js'), ['1:data-url', '2:data-url', '3:data-url']);
    assert.deepEqual(rulesOf('<script>document.body.style.background = "url(data:x)";</script>', 'x.html'), ['1:data-url']);
    // Not data: URLs.
    assert.deepEqual(rulesOf('@import url(/a.css);\n@import "theme.css" layer(product);\n.a { content: "data: none" }\n.b { background: image-set("a.png" 1x) }', 'x.css'), []);
    assert.deepEqual(rulesOf('const s = "data:text";\nconst label = "Metadata: x";\nconst u = "url(/a.png)";', 'x.js'), []);
    assert.equal(hasDataUrl('"data:x"'), false); // a bare quoted data: counts only inside image-set() or @import
    assert.equal(hasDataUrl('"data:x"', { quoted: true }), true);
  });

  it('lets a host repoint the mask files, and nothing else', () => {
    assert.deepEqual(rulesOf('@layer product { :root { --ob-mask-chevron: url("/static/chevron.svg"); --ob-mask-check: url(/c.svg); --ob-mask-separator: url(/s.svg); } }', 'x.css'), []);
    assert.deepEqual(rulesOf(':root { --ob-mask-rocket: url(/r.svg); }\n:root { --ob-color-accent: var(--ob-color-text); }', 'x.css'), ['1:token-override', '2:token-override']);
    assert.deepEqual(rulesOf(':root { --ob-mask-check: url("data:image/svg+xml,x"); }', 'x.css'), ['1:data-url']);
    assert.deepEqual(rulesOf('<div style={{ "--ob-mask-check": "url(/c.svg)" }} />;\nel.style.setProperty("--ob-mask-chevron", "url(/c.svg)");', 'x.tsx'), []);
    assert.deepEqual(rulesOf('<div style={{ "--ob-mask-rocket": "url(/r.svg)" }} />;\nel.style.setProperty("--ob-color-accent", "x");', 'x.tsx'), ['1:token-override', '2:token-override']);
  });

  it('is not fooled by comparisons that look like tags in script code', () => {
    const paint = 'export function paint(nodes) {\n  for (let i = 0; i<nodes.length; i++) {\n    nodes[i].style.color = "#123456";\n  }\n  return nodes.map(n => n.id);\n}\n';
    for (const file of ['p.ts', 'p.js', 'p.tsx']) assert.deepEqual(rulesOf(paint, file), ['3:raw-colour'], file);
    assert.deepEqual(rulesOf('if (a<b) { theme = "#ff0000"; } else if (c > d) {}', 'x.ts'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('for (let i=0;i<n;i++){ el.style.color = "#fff"; } if (x > 1) y();', 'x.ts'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<script>if (a<b) { c = "#fff" } d = e > f</script>', 'x.html'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<script>if (a<b) { c = "#fff" } d = e > f</script>', 'x.vue'), ['1:raw-colour']);
  });

  it('checks colour attributes, style objects and Vue style bindings', () => {
    assert.equal(validateSource('<div style={{ color: "#fff" }} onClick={() => paint("#000")} />', 'x.tsx', rules).length, 2);
    assert.deepEqual(rulesOf('<template><a href="#feed" :style="{ color: \'#fff\' }">x</a></template>', 'x.vue'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<template><div :title="\'#fff\'"/></template>', 'x.vue'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<svg><rect fill={"#fff"}/></svg>', 'x.tsx').slice(0, 1), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<a href="#feed">x</a>\n<path fill="#fff"/>', 'x.html'), ['2:raw-colour']);
  });

  it('flags ob- classes that are not in the manifest', () => {
    assert.deepEqual(rulesOf('.ob-made-up { padding: 0 }\n.ob-card { padding: 0 }', 'x.css'), ['1:unknown-class']);
    assert.deepEqual(rulesOf('<div class="ob-card ob-cardx">\n<div class="product-card">', 'x.html'), ['1:unknown-class']);
    assert.deepEqual(rulesOf("<div className=\"ob-nope\" />\nel.classList.add('ob-other');\nconst k = 'ob-theme';\nconst t = `ob-button--${v}`;", 'x.tsx'),
      ['1:unknown-class', '2:unknown-class']);
    assert.deepEqual(rulesOf('.ob-\\63 ard { padding: 0 }\n.ob-\\78 { padding: 0 }', 'x.css'), ['2:unknown-class']);
  });

  it('flags unknown tokens', () => {
    assert.deepEqual(rulesOf('.a { color: var(--ob-color-nope); gap: var(--ob-space-4); }', 'x.css'), ['1:unknown-token']);
    assert.deepEqual(rulesOf("const s = { color: 'var(--ob-colour-text)' };", 'x.jsx'), ['1:unknown-token']);
  });

  it('fails when a product redefines a design system token', () => {
    assert.deepEqual(rulesOf(':root { --ob-color-accent: var(--ob-color-text); }\n.a { --brand-gap: 4px; }\n@layer product { .b { --ob-radius-card: 0; } }', 'x.css'),
      ['1:token-override', '3:token-override']);
    assert.deepEqual(rulesOf('<div style="--ob-space-gap: 0">x</div>', 'x.html'), ['1:token-override']);
    assert.deepEqual(rulesOf("el.style.setProperty('--ob-color-accent', v);\nconst s = { '--ob-space-gap': 0 };\nconst v = get('--ob-space-gap');\nconst w = x ? '--ob-a' : '--ob-b';", 'x.js'),
      ['1:token-override', '2:token-override']);
  });

  it('flags root attribute values that do not exist, and skips expressions', () => {
    assert.deepEqual(rulesOf('<html data-character="crisp" data-accent="teal" data-theme="dark">\n<html data-accent="purple">\n<div data-character="Soft">\n<html data-theme="system">', 'x.html'),
      ['2:root-attribute', '3:root-attribute', '4:root-attribute']);
    assert.deepEqual(rulesOf('<html data-accent={accent} data-character="soft">', 'x.tsx'), []);
  });

  it('flags underlined links and buttons only', () => {
    assert.deepEqual(rulesOf('a:hover { text-decoration: underline }\n.btn { text-decoration-line: underline }\np { text-decoration: underline }\nnav a { text-decoration: none }', 'x.css'),
      ['1:underline', '2:underline']);
    assert.deepEqual(rulesOf('a { &:hover { text-decoration: underline } }', 'x.css'), ['1:underline']);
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

  it('warns on deprecated names without failing', () => {
    const withDeprecated = { ...rules, deprecated: new Map([['ob-card', 'ob-panel'], ['--ob-space-gap', '--ob-space-row']]) };
    const findings = validateSource('.ob-card { gap: var(--ob-space-gap) }', 'x.css', withDeprecated);
    assert.deepEqual(findings.map(f => [f.rule, f.severity]), [['deprecated', 'warning'], ['deprecated', 'warning']]);
    assert.match(findings[0].message, /use ob-panel|use --ob-space-row/);
  });
});

describe('validator scanners', () => {
  it('scan CSS into preludes and declarations, with at-rule blocks', () => {
    const { preludes, declarations } = scanCss('@media (x) { .a { color: red } } .b{} @font-face { src: x; }');
    assert.deepEqual(preludes.map(p => p.text), ['@media (x)', '.a', '.b', '@font-face']);
    assert.deepEqual(declarations.map(d => [d.property, d.value.trim(), d.context.trim()]), [['color', 'red', '.a'], ['src', 'x', '@font-face']]);
    assert.deepEqual(scanCss('.a { background: url("x;y") ; color: "a;b" }').declarations.map(d => d.property), ['background', 'color']);
  });

  it('scan scripts: strings, template parts, nested expressions and comments together', () => {
    const { code, strings } = scanScript("a('x'); /* '#fff' */ b(`one ${c(`two ${'three'}`)} four`); // 'nope'\n\"5\\\"6\"");
    assert.deepEqual(strings.map(s => s.value), ['x', 'one ', 'two ', 'three', '', ' four', '5\\"6']);
    assert.doesNotMatch(code, /#fff|nope/);
    assert.deepEqual(scanScript('`open ${x').strings.map(s => s.value), ['open ']);
    assert.deepEqual(scanScript("'unterminated\nnext").strings.map(s => s.value), ['unterminated']);
  });

  it('decodes CSS escapes and finds lines by binary search', () => {
    assert.equal(decodeCssEscapes('\\23 fff \\# \\0 \\110000x'), '#fff # \ufffd\u{10ffff}x');
    const starts = lineStarts('a\nb\n\nc');
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(o => lineOf(starts, o)), [1, 1, 2, 2, 3, 4]);
  });

  it('parse attributes', () => {
    const attrs = parseAttributes(' class="a b" disabled data-x=\'1\' onClick={() => go({ a: 1 })}');
    assert.equal(attrs.get('class'), 'a b');
    assert.equal(attrs.get('disabled'), '');
    assert.equal(attrs.get('data-x'), '1');
    assert.ok(attrs.has('onclick'));
  });

  it('keep scanning after an unterminated tag', () => {
    const tags = [...startTags('<div class="a\n<p class="ob-nope">\n<span>')].map(t => t.tag);
    assert.deepEqual(tags, ['p', 'span']);
    assert.deepEqual(rulesOf('<div class="x\n<span class="ob-nope">', 'x.html'), ['2:unknown-class']);
    assert.deepEqual(rulesOf(`<div title="${'a'.repeat(3000)}\n<span class="ob-nope">`, 'x.html'), ['2:unknown-class']);
    assert.deepEqual([...startTags('a < b and 1<2 <i>')].map(t => t.tag), ['i']);
  });

  it('handle unterminated comments and spaced end tags', () => {
    assert.equal(blankBetween('a/*b*/c/*d', '/*', '*/'), 'a     c   ');
    assert.equal(stripUrls('x url( "a)b" ) y URL(c) z url(d'), 'x              y        z      ');
    assert.deepEqual(elementBodies('<scripts>x</scripts><SCRIPT type="module">y</script >', 'script'), [{ offset: 42, content: 'y' }]);
    assert.deepEqual(elementBodies('<script', 'script'), []);
    assert.deepEqual(rulesOf('<script>const a = "#123456";</script >\n<p>#fff</p>', 'x.html'), ['1:raw-colour']);
    assert.deepEqual(rulesOf('<style>.a { color: #000 }</style\n>', 'x.html'), ['1:raw-colour']);
  });

  it('ignores unknown file types when given text directly', () => {
    assert.deepEqual(validateSource('color: #fff', 'notes.md', rules), []);
  });
});

describe('validator performance on hostile input', () => {
  const MB = 1024 * 1024;
  const timed = (label, text, file) => {
    const started = performance.now();
    validateSource(text, file, rules);
    const ms = performance.now() - started;
    assert.ok(ms < 2000, `${label}: ${Math.round(ms)} ms`);
    return ms;
  };
  const cases = [
    ['CSS ".x{" + "a" x N', `.x{${'a'.repeat(MB)}`, 'x.css'],
    ['CSS ".x{a:b;" nested x N', '.x{a:b;'.repeat(MB / 7), 'x.css'],
    ['CSS "{" x N then declarations', `${'.x{'.repeat(MB / 6)}${'a:b;'.repeat(MB / 8)}`, 'x.css'],
    ['CSS "url(" x N', `.a{b:${'url('.repeat(MB / 4)}}`, 'x.css'],
    ['CSS escapes', `.a{color:${'\\'.repeat(MB)}}`, 'x.css'],
    ['CSS many findings', '.a{color:#000}\n'.repeat(MB / 15), 'x.css'],
    ['SCSS "//" x N', '//'.repeat(MB / 2), 'x.scss'],
    ['JS unterminated quote', `'${'a'.repeat(MB)}`, 'x.js'],
    ['JS quotes x N', '"\''.repeat(MB / 2), 'x.js'],
    ['JS template nesting', '`${'.repeat(MB / 3), 'x.js'],
    ['JS "/*" x N', '/*'.concat('a/*'.repeat(MB / 3)), 'x.js'],
    ['JS many findings', "c('#000');\n".repeat(MB / 11), 'x.js'],
    ['JS href fragments x N', 'href="#a"'.repeat(MB / 9), 'x.tsx'],
    ['JS long line of strings', `${'to '.repeat(MB / 6)}${'"#a"'.repeat(MB / 8)}`, 'x.js'],
    ['JS classList', 'classList.add(('.repeat(MB / 15), 'x.js'],
    ['HTML "<a" x N', '<a'.repeat(MB / 2), 'x.html'],
    ['HTML \'<a "\' x N', '<a "'.repeat(MB / 4), 'x.html'],
    ['HTML "<!--" x N', '<!--'.repeat(MB / 4), 'x.html'],
    ['HTML long attribute', `<div class${' '.repeat(MB)}`, 'x.html'],
    ['HTML many findings', '<div class="ob-nope"></div>\n'.repeat(MB / 28), 'x.html'],
    ['TSX "<a b={" x N', '<a b={'.repeat(MB / 6), 'x.tsx'],
  ];
  for (const [label, text, file] of cases) it(label, () => { timed(label, text, file); });

  // Every pattern added in 0.2.0, on about 1 MB of the input that would make a
  // backtracking pattern super-linear. Each must finish well under a second.
  const fast = (label, text, file) => assert.ok(timed(label, text, file) < 1000, label);
  const rules020 = [
    ['data-url: "url(" + 1 MB of spaces', `.a{b:url(${' '.repeat(MB)}}`, 'x.css'],
    ['data-url: "url(" + 1 MB of newlines', `.a{b:url(${'\n'.repeat(MB)}}`, 'x.css'],
    ['data-url: "image-set(" x 100k', `.a{b:${'image-set('.repeat(100000)}}`, 'x.css'],
    ['data-url: \'image-set("\' x N', `.a{b:${'image-set("'.repeat(MB / 11)}}`, 'x.css'],
    ['data-url: \'url(" \' x N', `.a{b:${'url(" '.repeat(MB / 6)}}`, 'x.css'],
    ['data-url: "-webkit-" x N', `.a{b:${'-webkit-'.repeat(MB / 8)}}`, 'x.css'],
    ['data-url: image-set( + quote and space x N', `.a{b:image-set(${'\' '.repeat(MB / 2)}}`, 'x.css'],
    ['data-url: quote + 1 MB of spaces', `.a{b:image-set("${' '.repeat(MB)}}`, 'x.css'],
    ['data-url: line continuations x N', `.a{b:url(${'\\\n'.repeat(MB / 2)}}`, 'x.css'],
    ['data-url: @import + quotes x N', `@import ${'" '.repeat(MB / 2)};`, 'x.css'],
    ['data-url: "@import" x N', '@import '.repeat(MB / 8), 'x.css'],
    ['data-url: style attribute "image-set(" x N', `<div style="${'image-set('.repeat(100000)}"></div>`, 'x.html'],
    ['data-url: JSX style + 1 MB of spaces', `<div style={{ a: "url(${' '.repeat(MB)}" }} />`, 'x.tsx'],
    ['data-url: script strings "url(" x N', `"${'url( '.repeat(MB / 5)}"`, 'x.js'],
    ['data-url: script string escapes "\\u{" x N', `"url(${'\\u{1'.repeat(MB / 4)}"`, 'x.js'],
    ['data-url: script string escapes "\\x6" x N', `"url(${'\\x6'.repeat(MB / 3)}"`, 'x.js'],
    ['token-override: --ob-mask- with a 1 MB name', `:root{--ob-mask-${'a-'.repeat(MB / 2)}:x}`, 'x.css'],
    ['link fragment: " to=" x N', `${' to='.repeat(MB / 4)}"#fff"`, 'x.tsx'],
    ['link fragment: "x to={" x N', `${'x to={'.repeat(MB / 6)}"#fff"`, 'x.tsx'],
    ['link fragment: href= + spaces before every string', `${'href=      "#a" '.repeat(MB / 16)}`, 'x.tsx'],
    ['link fragment: 1 MB of spaces then to=', `${' '.repeat(MB)}to="#fff"`, 'x.tsx'],
    // remote-font (0.3.0)
    ['remote-font: @font-face src "url(" + 1 MB of spaces', `@font-face{src:url(${' '.repeat(MB)}}`, 'x.css'],
    ['remote-font: @font-face src "url(\" " x N', `@font-face{src:${'url(" '.repeat(MB / 6)}}`, 'x.css'],
    ['remote-font: @font-face src scheme of 1 MB', `@font-face{src:url(a${'a'.repeat(MB)}}`, 'x.css'],
    ['remote-font: @font-face src "url(a+" x N', `@font-face{src:${'url(a+'.repeat(MB / 6)}}`, 'x.css'],
    ['remote-font: @font-face src "url(a:/" x N', `@font-face{src:${'url(a:/'.repeat(MB / 7)}}`, 'x.css'],
    ['remote-font: "@font-face{src:url(" x N', '@font-face{src:url('.repeat(MB / 19), 'x.css'],
    ['remote-font: @import + "//" x N', `@import "${'//'.repeat(MB / 2)}";`, 'x.css'],
    ['remote-font: <link href= + 1 MB of spaces', `<link as="font" href="${' '.repeat(MB)}">`, 'x.html'],
    ['remote-font: <link as=font href="//" x N', '<link as=font href="//x">'.repeat(MB / 25), 'x.html'],
    ['remote-font: <link href= scheme of 1 MB', `<link as="font" href="${'a'.repeat(MB)}">`, 'x.html'],
    ['remote-font: href of "&#x2F;" x N', `<link rel="preconnect" href="${'&#x2F;'.repeat(MB / 6)}">`, 'x.html'],
    ['remote-font: href of "&#" x N', `<link as="font" href="${'&#'.repeat(MB / 2)}">`, 'x.html'],
    ['remote-font: href of "&#x1234567" x N', `<link as="font" href="${'&#x1234567'.repeat(MB / 10)}">`, 'x.html'],
    ['remote-font: href of 1 MB of backslashes', `<link as="font" href="${'\\'.repeat(MB)}">`, 'x.html'],
    ['remote-font: @font-face src of 1 MB of backslashes', `@font-face{src:url(${'\\'.repeat(MB)})}`, 'x.css'],
    ['remote-font: escaped property "s\\72 c" x N', `@font-face{${'s\\72 c'.repeat(MB / 6)}}`, 'x.css'],
    ['remote-font: href "https:" + 1 MB of slashes', `<link rel="stylesheet" href="https:${'/'.repeat(MB)}">`, 'x.html'],
    ['remote-font: href "https://" + 1 MB host', `<link rel="stylesheet" href="https://${'a'.repeat(MB)}">`, 'x.html'],
    ['remote-font: href "https://" + 1 MB of "@:"', `<link rel="stylesheet" href="https://${'@:'.repeat(MB / 2)}">`, 'x.html'],
    ['remote-font: href scheme of 1 MB then "://"', `<link rel="stylesheet" href="${'a'.repeat(MB)}://x">`, 'x.html'],
    ['remote-font: href of soft hyphens x N', `<link rel="stylesheet" href="https://${'&shy;'.repeat(MB / 5)}">`, 'x.html'],
    ['remote-font: @import "url(" x N', `@import ${'url( '.repeat(MB / 5)};`, 'x.css'],
    ['remote-font: @font-face src "url(h" x N', `@font-face{src:${'url(h'.repeat(MB / 5)}}`, 'x.css'],
    ['remote-font: "s\\72 c:" then 1 MB of spaces', `@font-face{s\\72 c:${' '.repeat(MB)}}`, 'x.css'],
  ];
  for (const [label, text, file] of rules020) it(label, () => { fast(label, text, file); });

  it('hasDataUrl and the vendored-name pattern stay linear on 1 MB', () => {
    for (const text of [`url(${' '.repeat(MB)}`, 'image-set('.repeat(100000), `image-set(${'" '.repeat(MB / 2)}`, '\\\n'.repeat(MB / 2), '\\64 '.repeat(MB / 4)]) {
      const started = performance.now();
      hasDataUrl(text);
      hasDataUrl(text, { quoted: true });
      assert.ok(performance.now() - started < 1000);
    }
    const started = performance.now();
    vendoredFiles(tempDir(), { [`masks/${'a.'.repeat(MB / 2)}!`]: 'x', [`fonts/${'a.'.repeat(MB / 2)}!`]: 'w', [`${'a-'.repeat(MB / 2)}.`]: 'y', [`${'.a'.repeat(MB / 2)}`]: 'z' });
    assert.ok(performance.now() - started < 1000);
  });

  it('keeps memory flat on 2 MB of deep CSS nesting, Latin and non-Latin, under a 256 MB heap', () => {
    const script = `
      import { loadRules, MAX_BYTES, validateSource } from ${JSON.stringify(new URL('../validate.mjs', import.meta.url).href)};
      const rules = loadRules();
      for (const unit of ['a{', '\u044f{', '.ob-card{']) validateSource(unit.repeat(Math.floor(MAX_BYTES / unit.length)), 'x.css', rules);
      console.log('ok');`;
    const result = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20000 });
    assert.equal(result.status, 0, result.stderr.slice(0, 500));
    assert.equal(result.stdout.trim(), 'ok');
  });

  it('refuses a file over 2 MB', () => {
    assert.throws(() => validateSource('a'.repeat(MAX_BYTES + 1), 'x.css', rules), /larger than 2 MB/);
  });
});

describe('validator files and command', () => {
  function fixture() {
    const dir = tempDir();
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'node_modules', 'lib'), { recursive: true });
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'src', 'app.css'), '.a { color: #000; }\n');
    writeFileSync(join(dir, 'src', 'app.test.js'), "const c = '#000';\n");
    writeFileSync(join(dir, 'src', 'notes.md'), '#000\n');
    writeFileSync(join(dir, 'src', 'logo.svg'), '<svg><path fill="#000"/></svg>\n');
    writeFileSync(join(dir, 'dist', 'out.css'), '.a { color: #000; }\n');
    writeFileSync(join(dir, 'node_modules', 'lib', 'x.css'), '.a { color: #000; }\n');
    return dir;
  }

  it('walks folders, skipping dependencies, tests and the design system itself, but not product dist folders', () => {
    const dir = fixture();
    assert.deepEqual(collectFiles([dir]).files.map(f => f.slice(dir.length)), ['/dist/out.css', '/src/app.css', '/src/logo.svg']);
    assert.equal(isSystemFile(join(PACKAGE_DIR, 'dist/design-system.css'), PACKAGE_DIR), true);
    assert.equal(isSystemFile(join(PACKAGE_DIR, 'demo/index.html'), PACKAGE_DIR), false);
    assert.equal(isSystemFile(join(REPO, 'products/x.css'), PACKAGE_DIR), false);
    assert.deepEqual(validatePaths([join(PACKAGE_DIR, 'dist')]).findings, []);
  });

  it('does not follow symbolic links', () => {
    const dir = fixture();
    const outside = tempDir();
    writeFileSync(join(outside, 'secret.css'), '.a { color: #000; }\n');
    symlinkSync(outside, join(dir, 'linked'));
    symlinkSync(join(outside, 'secret.css'), join(dir, 'src', 'link.css'));
    const { files, notes } = collectFiles([dir]);
    assert.ok(files.every(f => !f.includes('secret') && !f.endsWith('link.css')));
    assert.equal(notes.length, 2);
    assert.match(notes[0], /symbolic link/);
  });

  it('refuses explicitly named unsupported files and files over 2 MB', () => {
    const dir = fixture();
    assert.throws(() => collectFiles([join(dir, 'src', 'notes.md')]), /unsupported file type/);
    writeFileSync(join(dir, 'big.css'), 'a'.repeat(MAX_BYTES + 1));
    assert.throws(() => collectFiles([join(dir, 'big.css')]), /larger than 2 MB/);
  });

  it('exits 2 when nothing supported was checked', () => {
    const io = () => {
      const out = { logs: [], errors: [] };
      return [out, { log: m => out.logs.push(m), error: m => out.errors.push(m) }];
    };
    const empty = tempDir();
    const unsupported = tempDir();
    writeFileSync(join(unsupported, 'notes.md'), '#000\n');
    writeFileSync(join(unsupported, 'data.json'), '{}\n');
    const linked = tempDir();
    writeFileSync(join(linked, 'real.css'), '.a { color: red; }\n');
    symlinkSync(join(linked, 'real.css'), join(linked, 'link.css'));
    const skipped = tempDir();
    mkdirSync(join(skipped, 'node_modules'));
    writeFileSync(join(skipped, 'node_modules', 'x.css'), '.a { color: red; }\n');
    writeFileSync(join(skipped, 'a.test.js'), "const c = '#000';\n");
    for (const [label, args, cwd] of [['empty folder', ['.'], empty], ['only unsupported files', ['.'], unsupported], ['named symlink', ['link.css'], linked],
      ['fully skipped tree', ['.'], skipped], ["the system's own dist", [join(PACKAGE_DIR, 'dist')], empty]]) {
      const [out, handlers] = io();
      assert.equal(main(args, { ...handlers, cwd }), 2, label);
      assert.match(out.errors.at(-1), /no supported files found/, label);
      assert.ok(!out.logs.some(l => /passed/.test(l)), label);
    }
    const [out, handlers] = io();
    assert.equal(main(['.'], { ...handlers, cwd: linked }), 1); // the real file is still checked
    assert.ok(out.logs.includes('Checked 1 file.'));
  });

  it('skips system files only inside the real design system package', () => {
    const fake = tempDir();
    writeFileSync(join(fake, 'components.manifest.json'), '{}');
    writeFileSync(join(fake, 'package.json'), '{"name":"not-the-design-system"}');
    assert.equal(isDesignSystemPackage(fake), false);
    assert.equal(isDesignSystemPackage(tempDir()), false);
    assert.equal(isDesignSystemPackage(PACKAGE_DIR), true);
    const vendored = vendoredFiles(fake, { 'tokens.css': 'sha256-x', '../escape.css': 'sha256-y' });
    writeFileSync(join(fake, 'tokens.css'), '.a{}');
    assert.equal(vendored(join(fake, 'tokens.css')), false); // hash differs: checked
    assert.equal(vendored(join(fake, 'other.css')), false);
    // Mask files one level down are vendored too; any other path in a name is ignored.
    mkdirSync(join(fake, 'masks'));
    writeFileSync(join(fake, 'masks', 'check.svg'), '<svg/>');
    writeFileSync(join(fake, 'escape.css'), '.a{}');
    const sha = text => `sha256-${createHash('sha256').update(text).digest('base64')}`;
    writeFileSync(join(fake, 'other.css'), '.b{}');
    const masks = vendoredFiles(fake, { 'masks/check.svg': sha('<svg/>'), 'masks/../escape.css': sha('.a{}'), [join(fake, 'other.css')]: sha('.b{}'), 'masks/sub/x.svg': sha('<svg/>') });
    assert.equal(masks(join(fake, 'masks', 'check.svg')), true);
    assert.equal(masks(join(fake, 'escape.css')), false);
    assert.equal(masks(join(fake, 'other.css')), false);
    // Font files one level down in fonts/, exactly like masks/: never "..", absolute or deeper.
    mkdirSync(join(fake, 'fonts', 'sub'), { recursive: true });
    writeFileSync(join(fake, 'fonts', 'inter-variable.woff2'), 'wOF2');
    writeFileSync(join(fake, 'fonts', 'sub', 'x.woff2'), 'wOF2');
    const fonts = vendoredFiles(fake, { 'fonts/inter-variable.woff2': sha('wOF2'), 'fonts/../escape.css': sha('.a{}'), 'fonts/sub/x.woff2': sha('wOF2'), [join(fake, 'fonts', 'abs.woff2')]: sha('wOF2'), 'fonts\\..\\escape.css': sha('.a{}'), 'other/x.woff2': sha('wOF2') });
    assert.equal(fonts(join(fake, 'fonts', 'inter-variable.woff2')), true);
    assert.equal(fonts(join(fake, 'fonts', 'sub', 'x.woff2')), false);
    assert.equal(fonts(join(fake, 'escape.css')), false);
    writeFileSync(join(fake, 'fonts', 'inter-variable.woff2'), 'edited');
    assert.equal(fonts(join(fake, 'fonts', 'inter-variable.woff2')), false, 'an edited font is not the shipped one');
  });

  it('passes on this repository: products and the gallery', () => {
    assert.deepEqual(validatePaths([join(REPO, 'products'), join(PACKAGE_DIR, 'demo')]).findings, []);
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
    assert.match(logs.at(-2), /^Checked \d+ files\.$/);
    assert.equal(main([], io), 2);
    assert.equal(main(['--help'], io), 0);
    assert.match(logs.at(-1), /not a security control/);
    assert.equal(main(['does-not-exist'], io), 2);
    assert.match(errors.at(-1), /^validate: /);
    assert.equal(main(['src/notes.md'], io), 2);
    assert.match(errors.at(-1), /unsupported file type/);
    writeFileSync(join(dir, 'big.css'), 'a'.repeat(MAX_BYTES + 1));
    assert.equal(main(['big.css'], io), 2);
    assert.match(errors.at(-1), /larger than 2 MB/);
  });

  it('prints notes and warnings without failing', () => {
    const dir = fixture();
    writeFileSync(join(dir, 'ok.css'), '.ob-card { gap: var(--ob-space-gap) }\n');
    symlinkSync(join(dir, 'ok.css'), join(dir, 'link.css'));
    const errors = [];
    const logs = [];
    const deprecatedRules = { ...rules, deprecated: new Map([['ob-card', 'ob-panel']]) };
    assert.equal(main(['ok.css', 'link.css'], { log: m => logs.push(m), error: m => errors.push(m), cwd: dir, rules: deprecatedRules }), 0);
    assert.match(errors[0], /^ok\.css:1: warning deprecated: ob-card is deprecated; use ob-panel\./);
    assert.match(logs[0], /^note: skipped symbolic link/);
  });

  it('reports a missing rules file', () => {
    assert.throws(() => loadRules(tempDir()), /validate-rules\.json not found/);
  });
});
