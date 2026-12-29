// The strict HTML/SVG subset (review round 2, B2): what passes, what fails and with which rule, and that every
// cap is a problem rather than a skip.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { checkRepo, MARKUP_LIMITS, markupSpecifiers, srcsetUrls } from '../boundaries.mjs';
import { baseRepo, cleanup, linearBudget } from './helpers.mjs';

after(cleanup);

const html = 'products/a/index.html';
const rulesOf = (src, opts) => [...new Set(markupSpecifiers(src, opts).problems.map(p => p.rule))];
const specsOf = (src, opts) => markupSpecifiers(src, opts).specs.map(s => s.spec);
const repoRules = files => checkRepo(baseRepo(files)).problems.map(p => `${p.file}:${p.rule}`);
const fails = (src, rule, opts) => assert.deepEqual(rulesOf(src, opts), [rule], `${JSON.stringify(src.slice(0, 80))} should fail ${rule}, got ${JSON.stringify(rulesOf(src, opts))}`);
const passes = (src, opts) => assert.deepEqual(markupSpecifiers(src, opts).problems, [], JSON.stringify(src.slice(0, 80)));

describe('markup: the subset that passes', () => {
  it('a normal page', () => {
    const page = [
      '<!doctype html>',
      '<html lang="en">',
      '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>A &amp; B</title>',
      '<link rel="stylesheet" href="./app.css"><script type="module" src="src/main.mjs"></script><script src=\'legacy.js\' defer></script>',
      '<script type="application/ld+json">{"@context":"https://schema.org","x":"<b>"}</script>',
      '<style>\n@import "./theme.css";\n.x { background: url(img.png) }\n</style></head>',
      '<body><!-- a comment, with text only --><p class="a" data-x=\'1\' hidden>a < b & c</p>',
      '<img srcset="a.png 1x, b.png 2x" src="a.png" alt=""><br/><textarea>plain text &lt;b&gt;</textarea>',
      '<svg viewBox="0 0 1 1"><use href="#icon"/></svg><svg/><a href="https://x.test/?a">x</a><a href="#top">y</a>',
      '<select name="s"><optgroup label="g"><option value="1" selected>One</option></optgroup><hr><option>Two</option></select></body></html>',
    ].join('\n');
    passes(page);
    assert.deepEqual(specsOf(page).sort(), ['#icon', '#top', './app.css', './theme.css', 'a.png', 'b.png', 'https://x.test/?a', 'img.png', 'legacy.js', 'src/main.mjs']);
    assert.deepEqual(repoRules({ [html]: page, 'products/a/README.md': '# a\n' }), []);
  });
  it('an SVG file with an XML declaration, namespaces and a style block', () => {
    const svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><style>.a{fill:red}</style><symbol id="a"><path d="M0 0"/></symbol><use xlink:href="#a"/></svg>\n';
    passes(svg, { svg: true });
    assert.deepEqual(specsOf(svg, { svg: true }), ['#a']);
  });
  it('srcset is split as the standard does', () => {
    assert.deepEqual(srcsetUrls('a.png 1x, b.png 2.5x,c.png 100w'), ['a.png', 'b.png', 'c.png']);
    assert.deepEqual(srcsetUrls(' a.png '), ['a.png']);
    assert.equal(srcsetUrls('a,b.png 1x'), null, 'a comma inside a URL is outside the subset');
    assert.equal(srcsetUrls('a.png 1x 2x'), null);
    assert.deepEqual(srcsetUrls('a.png 1x,'), ['a.png']);
    assert.deepEqual(srcsetUrls(',a.png, b.png 2x'), ['a.png', 'b.png']);
    assert.equal(srcsetUrls(',a.png,b.png 2x'), null, 'one URL with a comma, as the standard reads it');
    assert.equal(srcsetUrls('a.png (1x)'), null);
  });
});

describe('markup: attribute syntax (B2 item 1)', () => {
  it('an unquoted value anywhere fails', () => {
    for (const src of ['<img src=x.png>', '<div class=a></div>', '<a title="t" href=x>x</a>', "<script type=module src=x'/../b.mjs></script>", '<script src=x`></script>', '<SCRIPT TYPE=module SRC=../b/src/secret.mjs></SCRIPT>']) {
      fails(src, 'markup');
    }
    assert.match(markupSpecifiers('<img src=x.png>').problems[0].message, /quote the value, as src="..."/);
  });
  it('spaces around =, a / between attributes, a missing space, duplicates and odd names fail', () => {
    for (const src of ['<img src = "x.png">', '<img src= "x.png">', '<script/type="module"/src="x.mjs"></script>', '<img src="a"alt="b">', '<script src="a.mjs" src="../b.mjs"></script>', '<img "src"="x">', '<img @click="x">', '<x:script src="a.js"></x:script>']) {
      fails(src, 'markup');
    }
  });
  it('comments, doctypes and sections outside the subset fail', () => {
    for (const src of ['<!--><script src="x.js"></script><!-- -->', '<!---><img src="../b.png"> -->', '<!-- a --!><img src="../b"> -->', '<!-- never closed', '<!DOCTYPE foo>', '<![CDATA[x]]>', '<?php echo 1 ?>', '<p></p class="x">', '</ p>', '<p>\0</p>']) {
      fails(src, 'markup');
    }
    fails('<!doctype html>', 'markup', { svg: true });
    fails('<?xml version="1.0"?><?xml-stylesheet href="../b.css"?>', 'markup', { svg: true });
    fails('<?xml version="1.0" <x>?>', 'markup', { svg: true });
    fails('<?xml-stylesheet type="text/css" href="../b/s.css"?><svg xmlns="http://www.w3.org/2000/svg"></svg>', 'markup', { svg: true });
    fails('<?xml version="1.0" foo="x"?><svg/>', 'markup', { svg: true });
    fails('<?xml version="1.0"?><svg><?pi x?></svg>', 'markup', { svg: true });
    passes('<?xml version="1.0" encoding="UTF-8" standalone="no"?><svg/>', { svg: true });
  });
  it('a comment holds only text: no <, > or -- (F1c)', () => {
    for (const src of ['<!-- <script type="module" src="../b/src/secret.mjs"></script> -->', '<!--[if IE]><script src="../b.js"></script><![endif]-->', '<!-- a -- b -->', '<!-- a > b -->', '<!-->']) fails(src, 'markup');
    passes('<!-- TODO: tidy this up -->');
  });
  it('raw text ends only at a real end tag, and an unclosed one fails', () => {
    fails('<script src="a.js">', 'markup');
    fails('<style>.a{}', 'markup');
    fails('<script src="a.js"></script x>', 'markup');
    // </scriptx> does not end the script: the body holds a <.
    fails('<script src="a.js"></scriptx><img src="x.png"></script>', 'markup');
    passes('<script src="a.js"></script\n>');
  });
  it('/> does not close a raw-text element in HTML', () => {
    for (const tag of ['style', 'script', 'textarea', 'title']) fails(`<${tag}/>x</${tag}>`, 'markup');
    fails('<script type="importmap" src="m.json"/>{"imports":{}}</script>', 'markup');
    passes('<svg><path d="M0"/></svg><br/><img src="a.png"/>');
  });
});

describe('markup: caps are problems, never skips (B2 item 2)', () => {
  it('a start tag, a value, the attribute count and SVG nesting are capped', () => {
    fails(`<script type="module" data-p="${'a'.repeat(MARKUP_LIMITS.value + 1)}" src="../b.mjs"></script>`, 'input');
    const big = 'a'.repeat(MARKUP_LIMITS.value - 10);
    fails(`<img a="${big}" b="${big}" c="${big}">`, 'input');
    fails(`<img ${Array.from({ length: MARKUP_LIMITS.attributes + 1 }, (_, i) => `a${i}`).join(' ')}>`, 'input');
    fails('<svg>'.repeat(MARKUP_LIMITS.svgDepth + 1), 'input');
    fails('<img src="never closed>', 'input');
    fails('<img src="x.png"', 'input');
  });
});

describe('markup: URL and style attribute values (B2 item 3)', () => {
  it('character references, backslashes, tabs, newlines and control characters fail', () => {
    for (const value of ['&#46;&#46;/b/x.mjs', '&#0000000046;./b', '&#x000000002e;./b', '&period;&period;/b', 'a.png?x=1&amp;y=2', '..\\b\\x', '.\t./b', '..\n/b', '..\r/b', '\u0001../b', 'x\u007f']) {
      fails(`<script type="module" src="${value}"></script>`, 'markup-url');
    }
    fails('<img srcset="a.png 1x, &#46;&#46;/b.png 2x">', 'markup-url');
    fails('<div style="background:url(&#46;&#46;/b.png)"></div>', 'markup-url');
    fails('<div style="background:\\75rl(../b.png)"></div>', 'markup-url');
    fails('<div style="color:red;\nbackground:url(x.png)"></div>', 'markup-url');
    fails('<img srcset="a,b.png 1x">', 'markup-url');
  });
  it('a plain value is checked as a path', () => {
    assert.ok(repoRules({ [html]: '<img srcset="ok.png 1x, ../b/x.png 2x">\n' }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<div style="background:url(../b/x.png)"></div>\n' }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<a href="x" ping="../b/p">x</a>\n' }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<form action="../b/f"></form><button formaction="../b/g"></button>\n' }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<script type="module" src="/products/b/src/index.mjs"></script>\n' }).includes(`${html}:absolute-path`));
  });
});

describe('markup: no inline executable code (B2 item 4)', () => {
  it('inline script bodies, scripts without src and unknown types fail', () => {
    for (const src of ['<script>alert(1)</script>', '<script type="module">import "../b/x.mjs";</script>', '<script></script>', '<script src=""></script>', '<script src="a.js">x()</script>', '<script type="text/babel" src="a.js"></script>', '<script type="module&#x20;" src="a.js"></script>', '<script nomodule type="text/javascript">x</script>']) {
      fails(src, 'inline-script');
    }
    passes('<script type="text/javascript" src="a.js"></script><script type="MODULE" src="b.mjs">  \n</script>');
  });
  it('import maps and speculation rules fail, even with src', () => {
    for (const tag of ['<script type="importmap">', "<script type='ImportMap' src='m.json'>", '<script type=" importmap ">']) fails(`${tag}{"imports":{}}</script>`, 'importmap');
    fails('<script type="speculationrules">{"prefetch":[]}</script>', 'inline-script');
  });
  it('JSON data blocks are data, but may not hide markup', () => {
    passes('<script type="application/json">{"x":"import(\'../b\')"}</script>');
    fails('<script type="application/json"><!--<script></script>--></script>', 'markup');
  });
  it('event handler attributes and script URLs fail', () => {
    for (const src of ['<img src="x.png" onerror="import(\'../b.mjs\')">', '<body onload="x()"></body>', '<svg><a xlink:onclick="x"></a></svg>', '<div ONCLICK="x"></div>']) fails(src, 'inline-script');
    for (const url of ["javascript:import('../b')", 'JavaScript:x', '  javascript:x', 'data:text/html,<script>', 'vbscript:x', 'blob:https://x.test/1']) {
      fails(`<a href="${url}">x</a>`, 'inline-script');
    }
    fails('<form action="javascript:x"></form>', 'inline-script');
  });
  it('base, meta http-equiv, srcdoc, object, embed, portal and friends fail', () => {
    for (const src of ['<base href="../b/">', '<meta http-equiv="refresh" content="0;url=../b/x.html">', '<meta http-equiv="content-security-policy" content="x">', '<iframe srcdoc="<script src=x></script>"></iframe>',
      '<object data="x.swf"></object>', '<embed src="x.swf">', '<portal src="x"></portal>', '<xmp></xmp>', '<noscript></noscript>', '<math></math>', '<svg xml:base="../b/"></svg>']) {
      fails(src, 'markup');
    }
  });
  it('SVG script, foreignObject and href animation fail, inline or in .svg files', () => {
    const has = (src, rule, opts) => assert.ok(rulesOf(src, opts).includes(rule), `${src} should fail ${rule}, got ${JSON.stringify(rulesOf(src, opts))}`);
    fails('<svg><script href="../b/x.js"></script></svg>', 'inline-script');
    fails("<svg><script>import('&#46;&#46;/b/x.mjs')</script></svg>", 'inline-script');
    has('<svg><foreignObject><p>x</p></foreignObject></svg>', 'inline-script');
    fails('<svg><a href="#x"><set attributeName="href" to="javascript:x"/></a></svg>', 'markup');
    fails('<svg><a><animate attributeName="xlink:href" values="javascript:x"/></a></svg>', 'markup');
    fails('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>', 'inline-script', { svg: true });
    // A prefixed element name fails in an .svg file too: only the allowlist spelling is accepted.
    fails('<svg xmlns="http://www.w3.org/2000/svg"><x:script xmlns:x="http://www.w3.org/2000/svg">x()</x:script></svg>', 'markup', { svg: true });
    fails('<svg xmlns="http://www.w3.org/2000/svg"><h:script xmlns:h="http://www.w3.org/1999/xhtml" src="a.js"/></svg>', 'markup', { svg: true });
    fails('<svg><animate attributeName="opacity" values="0;1"/></svg>', 'markup');
  });
});

describe('markup: styles and SVG specifics (B2 item 5)', () => {
  it('<style> bodies and style attributes go through the CSS scanner', () => {
    assert.ok(repoRules({ [html]: "<style>\n@import\n'../b/x.css';\n</style>\n" }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<style>.x{background:\\75rl(../b/x.png)}</style>\n' }).includes(`${html}:outside-project`));
    assert.ok(repoRules({ [html]: '<style>@import "./ok.css" layer(x);</style><div style="--a: 1"></div>\n' }).every(r => !r.startsWith(html)));
  });
  it('SVG presentation attributes with url() are checked; SVG values may not use references', () => {
    assert.ok(repoRules({ 'products/a/i.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(../b/x.svg#g)"/></svg>\n' }).includes('products/a/i.svg:outside-project'));
    fails('<svg><rect fill="u&#114;l(../b/x.svg#g)"/></svg>', 'markup-url');
    fails('<svg><style>@import "&#46;&#46;/b.css";</style></svg>', 'markup');
    fails('<svg><style><a href="x"></a></style></svg>', 'markup');
  });
  it('only allowlisted SVG elements, spelled as in SVG; title and desc hold text only (F1a)', () => {
    passes('<svg viewBox="0 0 2 2"><defs><linearGradient id="g"><stop offset="0"/></linearGradient><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><g><title>T</title><desc>D</desc><circle r="1"/><text><tspan>x</tspan></text><filter id="f"><feGaussianBlur stdDeviation="1"/></filter></g></svg>');
    for (const src of ['<svg><p></p></svg>', '<svg><font color="red"></font></svg>', '<svg><lineargradient></lineargradient></svg>', '<svg><textarea>x</textarea></svg>', '<svg><title><a href="x">x</a></title></svg>', '<svg><desc>a <b>b</b></desc></svg>', '<svg><switch></switch></svg>', '<svg><svg:path/></svg>']) {
      fails(src, 'markup');
    }
    fails('<svg xmlns="http://www.w3.org/2000/svg"><g xmlns="http://www.w3.org/1999/xhtml"></g></svg>', 'markup', { svg: true });
    fails('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="../b/x.svg"/></svg>', 'markup', { svg: true });
  });
  it('the gate\'s desync reproductions fail (F1)', () => {
    const SEC = '../b/src/secret.mjs';
    for (const src of [
      `<svg><p><textarea><b title='</textarea><script type="module" src="${SEC}"></script>'></b></textarea></p></svg>`,
      `<svg><p><title><!--</title><script type="module" src="${SEC}"></script>--></title></p></svg>`,
      `<svg><title><iframe><!--</iframe><script>import('${SEC}')</script>--></iframe></title></svg>`,
      `<svg><font color="red"></font><textarea><!--</textarea><script>import('${SEC}')</script>--></textarea></svg>`,
    ]) assert.ok(rulesOf(src).includes('markup'), src);
  });
  it('text-only content holds no <, in any context (F1b)', () => {
    for (const src of ['<textarea><b>x</b></textarea>', "<p><textarea><b title='</textarea><script src=\"x.js\"></script>'></b></textarea></p>", '<title><!--</title>--></title>', '<option>a <b>b</b></option>', '<style>a{content:"<"}</style>']) fails(src, 'markup');
    for (const src of ['<iframe src="x.html"></iframe>', '<noembed></noembed>', '<noframes></noframes>', '<xmp></xmp>', '<plaintext>', '<listing></listing>']) fails(src, 'markup');
    fails('<select><textarea>x</textarea></select>', 'markup');
    fails('<select><select></select></select>', 'markup');
    fails('<script type="application/json">{"a":"</scriptx>"}</script>', 'markup');
    passes('<select><option>A &lt; B</option></select><textarea>x</textarea>');
  });
  it('line numbers follow the source', () => {
    const { problems, specs } = markupSpecifiers('<p>\n</p>\n<style>\n\n@import "y.css";\n</style>\n<img src=x>');
    assert.equal(specs.find(s => s.spec === 'y.css').line, 5);
    assert.equal(problems[0].line, 7);
  });
});

describe('markup: a file reports at most 50 problems, plus a count', () => {
  it('a page full of handlers', () => {
    const found = checkRepo(baseRepo({ [html]: '<i onclick="x"></i>\n'.repeat(500) })).problems.filter(p => p.file === html);
    assert.equal(found.length, 51);
    assert.match(found.at(-1).message, /450 more problem\(s\) in this file not listed/);
  });
});

describe('markup: well formed and balanced (round 4, H1)', () => {
  it('a stray, mismatched or misnested end tag fails', () => {
    for (const src of ['<svg></p><style/>@import "../b/s.css";</style></svg>', '<svg></br><style>@import "../b/s.css";</style></svg>', '<svg></p></svg>', '</p>', '</br>',
      '<div><svg></div></svg>', '<p><svg></p></svg>', '<svg><a href="x.html"></A></svg>', '<svg></SVG>', '</select><img src="a.png">', '<div></span></div>', '<img src="a.png"></img>', '<svg></svg></svg>']) {
      fails(src, 'markup');
    }
    assert.match(markupSpecifiers('<svg></p></svg>').problems[0].message, /does not close the innermost open element \(the open element is <svg>\)/);
    assert.match(markupSpecifiers('<p></br></p>').problems[0].message, /<br> has no end tag/);
    assert.match(markupSpecifiers('</p>').problems[0].message, /no element is open/);
  });
  it('an element still open at the end of the file fails, and end tags are never omitted', () => {
    for (const src of ['<div>', '<svg><g></svg>', '<ul><li>a<li>b</ul>', '<p>a<p>b', '<table><tr><td>x</table>', '<html><body>']) fails(src, 'markup');
    fails('<svg xmlns="http://www.w3.org/2000/svg"><g>', 'markup', { svg: true });
    assert.match(markupSpecifiers('<div><span></span>').problems[0].message, /<div> is never closed \(1 element open/);
    passes('<ul><li>a</li><li>b</li></ul><table><tr><td>x</td></tr></table><p>a</P><DIV>b</div>');
  });
  it('HTML end tags match in any case; SVG end tags, and text-only ends in SVG, exactly as written', () => {
    passes('<Div><SPAN>x</span></DIV><SCRIPT src="a.js"></script><TITLE>t</Title>');
    passes('<svg><linearGradient id="g"><stop offset="0"/></linearGradient><clipPath id="c"></clipPath><desc>d</desc></svg>');
    for (const src of ['<svg><linearGradient></lineargradient></svg>', '<svg><desc>x</Desc></svg>', '<svg><style>a{}</STYLE></svg>', '<svg><title>t</TITLE></svg>']) fails(src, 'markup');
  });
  it('prefixed element names fail in start and end tags, in .html and .svg', () => {
    for (const src of ['<x:svg></x:svg>', '<svg></x:svg>', '<svg><svg:g></svg:g></svg>', '<div></x:div>', '<svg><defs></defs></svg:svg>']) fails(src, 'markup');
    fails('<svg xmlns="http://www.w3.org/2000/svg"><svg:a href="x.html"/></svg>', 'markup', { svg: true });
    fails('<svg xmlns="http://www.w3.org/2000/svg"><g></svg:g></svg>', 'markup', { svg: true });
  });
  it('/> only on void HTML elements and on SVG elements inside SVG (not <style/> or <script/>)', () => {
    for (const src of ['<div/>', '<p/>x', '<span/>', '<a href="x"/>', '<svg><style/></svg>', '<svg><script/></svg>', '<option/>', '<select/>']) assert.ok(rulesOf(src).includes('markup'), src);
    fails('<svg xmlns="http://www.w3.org/2000/svg"><style/></svg>', 'markup', { svg: true });
    passes('<br/><hr/><img src="a.png"/><input/><meta charset="utf-8"/><link rel="icon" href="i.svg"/><svg/><svg><g/><title/><path d="M0"/></svg>');
  });
  it('nesting is capped', () => {
    fails('<div>'.repeat(MARKUP_LIMITS.depth + 1), 'input');
    passes(`${'<div>'.repeat(MARKUP_LIMITS.depth)}${'</div>'.repeat(MARKUP_LIMITS.depth)}`);
  });
  it('the gate reproductions fail in a repository', () => {
    for (const src of ['<svg></p><style/>@import "../b/s.css";</style></svg>\n', '<svg></x:svg><a href="ok.html"><set attributeName="href" to="../b/index.html"/></a></svg>\n']) {
      assert.ok(repoRules({ [html]: src }).includes(`${html}:markup`), src);
    }
  });
});

describe('markup: linear time on 2 MB hostile inputs (B2 item 2)', () => {
  const N = 2 * (1 << 20);
  const rep = s => s.repeat(Math.ceil(N / s.length)).slice(0, N);
  for (const [name, input, opts] of [
    ['<script "', rep('<script "')], ['<style "', rep('<style "')], ['<script', rep('<script')], ['<script ', rep('<script ')],
    ['quoted attributes', rep('<i a="b" c=\'d\'>')], ['comments', rep('<!-- x -->')], ['end tags', rep('</p>')], ['text with <', rep('a < b ')],
    ['empty scripts', rep('<script src="a.js"></script>')], ['style blocks', rep('<style>@import "a.css";</style>')], ['nested svg', rep('<svg><g><path d="M0"/></g></svg>')],
    ['svg file', rep('<rect fill="url(#a)"/>'), { svg: true }], ['long value', `<img alt="${'a'.repeat(N)}">`], ['unterminated comment', `<!--${'-'.repeat(N)}`],
    ['balanced elements', rep('<div><span>x</span></div>')], ['deep nesting', rep(`${'<div>'.repeat(1000)}${'</div>'.repeat(1000)}`)],
  ]) {
    it(`${name} within the linear-time budget`, () => {
      linearBudget();
      const start = performance.now();
      markupSpecifiers(input, opts);
      const ms = performance.now() - start;
      assert.ok(ms < linearBudget(), `${name} took ${ms.toFixed(0)} ms (budget ${linearBudget().toFixed(0)} ms)`);
    });
  }
});
