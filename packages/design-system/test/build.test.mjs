import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { symlinkSync, unlinkSync } from 'node:fs';
import { assertCspSafe, assertFontFaceOnly, assertPlainCss, build, cssHasDataUrl, buildTokensCss, extraFiles, FONT_FILE, SAFE_PROSE, SAFE_TEXT, stripCssComments, hostProperties, isFontsCss, LAYERS, loadSources, main, PACKAGE_DIR, publicNames, SAFE_MASK, staleFiles, tokenCatalogue, typefaceOf } from '../scripts/build.mjs';
import { fallbackOverrides, fontDetails, fontMetrics, inRanges, unicodeRanges } from '../scripts/font-metrics.mjs';
import { loadTokens, readTokenFiles } from '../lib/tokens.mjs';

const outputs = build();
const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'components.manifest.json'), 'utf8'));
const model = loadTokens(readTokenFiles(join(PACKAGE_DIR, 'tokens')));
const css = outputs.get('dist/design-system.css');
const gallery = outputs.get('demo/index.html');
const guide = outputs.get('dist/AGENT-GUIDE.md');
const manifestClasses = new Set(manifest.components.flatMap(c => [...c.classes, ...Object.values(c.variants).flat()]));
const cssClasses = new Set([...outputs.get('dist/components.css').replace(/url\([^)]*\)/g, '').matchAll(/\.(ob-[\w-]+)/g)].map(m => m[1]));
const pkg = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8'));
// Generated text files; the font files are Buffers.
const texts = [...outputs].filter(([, content]) => typeof content === 'string');
const temps = [];
after(() => temps.forEach(dir => rmSync(dir, { recursive: true, force: true })));

// The security gate's payloads: each would close a CSS comment and add a rule.
const PAYLOADS = ['x */ @import "https://evil.example/a.css"; /*', '4 */ body{display:none} /*'];
const FIELDS = [
  ['stylesheet use', (f, v) => { f.stylesheets[0].use = v; }],
  ['family version', (f, v) => { f.families[0].version = v; }],
  ['fallback metrics', (f, v) => { f.families[1].fallback.metrics = v; }],
  ['family use', (f, v) => { f.families[0].use = v; }],
  ['family token', (f, v) => { f.families[0].token = v; }],
  ['family name', (f, v) => { f.families[0].family = v; }],
  ['fallback family', (f, v) => { f.families[0].fallback.family = v; }],
  ['local name', (f, v) => { f.families[0].fallback.bold = [v]; }],
  ['subset name', (f, v) => { f.subsets[0].name = v; }],
  ['subset use', (f, v) => { f.subsets[1].use = v; }],
  ['subset unicode-range', (f, v) => { f.subsets[0].unicodeRange = v; }],
  ['face subset', (f, v) => { f.families[2].faces[1].subset = v; }],
  ['description', (f, v) => { f.description = v; }],
  ['stylesheet character', (f, v) => { f.stylesheets[1].characters = [v]; }],
  ['face weight', (f, v) => { f.families[0].faces[0].weight = v; }],
  ['face style', (f, v) => { f.families[0].faces[0].style = v; }],
];

describe('build output', () => {
  it('is deterministic', () => {
    const again = build();
    assert.deepEqual([...again.keys()], [...outputs.keys()]);
    for (const [path, content] of outputs) assert.deepEqual(again.get(path), content, path);
    assert.doesNotMatch(texts.map(([, c]) => c).join('\n'), /\b20\d\d-\d\d-\d\dT\d\d:/); // no timestamps
  });

  it('is committed and up to date (run npm run design-system:build after changing tokens or src)', () => {
    assert.deepEqual(staleFiles(outputs), []);
  });

  it('declares the cascade layers in order and makes no external requests', () => {
    for (const file of ['dist/tokens.css', 'dist/components.css', 'dist/design-system.css']) {
      assert.ok(outputs.get(file).includes('@layer reset, tokens, base, components, utilities, product;'), file);
      assert.ok(outputs.get(file).startsWith(`/* @onebitforward/design-system ${pkg.version}. `), file);
    }
    for (const [path, content] of texts) {
      if (path.endsWith('.css')) assert.doesNotMatch(content, /@import/, path);
      assert.doesNotMatch(content, /url\(\s*['"]?(https?:)?\/\//i, path);
    }
  });

  it('keeps light values on :root and dark values behind both the media query and the explicit choice', () => {
    assert.match(css, /:root \{\s*color-scheme: light;/);
    assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{\s*color-scheme: dark;/);
    assert.match(css, /:root\[data-theme="dark"\] \{\s*color-scheme: dark;/);
    assert.match(css, /:root\[data-theme="dark"\]\[data-accent="blue"\],\s*:root\[data-theme="dark"\] \[data-accent="blue"\]/);
    assert.doesNotMatch(css, /light-dark\(/, 'light-dark() would ignore the explicit data-theme toggle');
    assert.match(css, /@media \(width < 600px\), \(pointer: coarse\) \{\s*:root,\s*\[data-character\] \{\s*--ob-control-height: var\(--ob-size-touch-target\);/);
    assert.match(css, /prefers-reduced-motion: reduce/);
  });

  it('defines every manifest class in CSS and every CSS class in the manifest', () => {
    assert.deepEqual([...manifestClasses].filter(c => !cssClasses.has(c)), []);
    assert.deepEqual([...cssClasses].filter(c => !manifestClasses.has(c)), []);
  });

  it('only uses manifest classes in the manifest examples', () => {
    for (const component of manifest.components) {
      for (const example of component.examples) {
        for (const match of example.html.matchAll(/class="([^"]*)"/g)) {
          for (const name of match[1].split(/\s+/).filter(n => n.startsWith('ob-'))) assert.ok(manifestClasses.has(name), `${component.name}/${example.variant}: ${name}`);
        }
      }
    }
  });

  it('only references tokens that exist', () => {
    const known = new Set([...tokenCatalogue(model).map(t => t.cssName), ...hostProperties(manifest)]);
    for (const match of css.matchAll(/var\((--ob-[\w-]+)/g)) assert.ok(known.has(match[1]), match[1]);
  });

  it('documents every token, component, icon and rule in the agent guide', () => {
    for (const entry of tokenCatalogue(model)) assert.ok(guide.includes(`\`${entry.cssName}\``), entry.cssName);
    for (const name of manifestClasses) assert.ok(guide.includes(`\`${name}\``), name);
    for (const icon of manifest.icons) assert.ok(guide.includes(`\`${icon}\``), icon);
    for (const rule of manifest.neverDo) assert.ok(guide.includes(rule.text), rule.rule);
    assert.match(guide, /data-character="crisp" data-accent="graphite"/);
    assert.match(guide, /script-src 'sha256-[A-Za-z0-9+/]+=*'/);
  });

  it('writes a valid tokens.json', () => {
    const json = JSON.parse(outputs.get('dist/tokens.json'));
    assert.equal(json.tokens.length, model.list.length);
    const soft = json.tokens.find(t => t.name === 'character.soft.card-border');
    assert.equal(soft.alias, 'color.transparent');
    const crispBorder = json.tokens.find(t => t.name === 'character.crisp.card-border');
    assert.ok(crispBorder.valueDark);
  });
});

describe('gallery', () => {
  it('has one section per component, with every example variant', () => {
    for (const component of manifest.components) {
      assert.match(gallery, new RegExp(`<section class="demo-section" id="component-${component.name}" data-component="${component.name}">`), component.name);
      for (const example of component.examples) {
        assert.ok(gallery.includes(`data-component="${component.name}" data-variant="${example.variant}"`), `${component.name}/${example.variant}`);
      }
    }
  });

  it('shows the foundations and the four sample screens', () => {
    for (const id of ['colour', 'accents', 'type', 'space', 'status', 'icons']) assert.ok(gallery.includes(`id="foundation-${id}"`), id);
    for (const a of manifest.root.assignments) {
      assert.ok(gallery.includes(`id="sample-${a.id}"`), a.id);
      assert.ok(gallery.includes(`data-sample-character="${a.character}" data-sample-accent="${a.accent}"`), a.id);
    }
    for (const accent of model.accents) assert.ok(gallery.includes(`<tr data-accent="${accent}">`), accent);
  });

  it('works under a strict CSP: no inline script, no inline style, external script only', () => {
    assert.doesNotMatch(gallery, /<script(?![^>]*\bsrc=)[^>]*>/);
    assert.doesNotMatch(gallery, /\sstyle\s*=/);
    assert.doesNotMatch(gallery, /\son[a-z]+\s*=/i);
    assert.match(gallery, /<script src="gallery\.js"><\/script>/);
    assert.match(gallery, /Review tool\./);
  });

  it('has unique ids', () => {
    const ids = [...gallery.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  });

  it('switcher accepts exactly the manifest values', () => {
    const script = readFileSync(join(PACKAGE_DIR, 'demo/gallery.js'), 'utf8');
    const list = name => JSON.parse(script.match(new RegExp(`${name}: (\\[[^\\]]*\\])`))[1].replace(/'/g, '"'));
    assert.deepEqual(list('character'), manifest.root.attributes['data-character'].values);
    assert.deepEqual(list('accent'), manifest.root.attributes['data-accent'].values);
    assert.deepEqual(manifest.root.attributes['data-character'].values, model.characters);
    assert.deepEqual(manifest.root.attributes['data-accent'].values, model.accents);
  });
});

describe('build command', () => {
  function copyPackage() {
    const dir = mkdtempSync(join(tmpdir(), 'ob-ds-'));
    temps.push(dir);
    for (const path of ['tokens', 'src', 'fonts', 'components.manifest.json', 'package.json', 'api-baseline.json', 'validate.mjs']) cpSync(join(PACKAGE_DIR, path), join(dir, path), { recursive: true });
    return dir;
  }
  const quiet = { log: () => {}, error: () => {} };

  it('writes, then checks clean, then reports a stale file', () => {
    const root = copyPackage();
    const errors = [];
    assert.equal(main(['--check'], { root, ...quiet, error: m => errors.push(m) }), 1);
    assert.match(errors[0], /stale/);
    assert.equal(main([], { root, ...quiet }), 0);
    assert.equal(main(['--check'], { root, ...quiet }), 0);
    writeFileSync(join(root, 'dist/tokens.css'), 'edited by hand');
    assert.equal(main(['--check'], { root, ...quiet }), 1);
    // A changed font file in dist/ is stale too (compared as bytes).
    assert.equal(main([], { root, ...quiet }), 0);
    const font = readFileSync(join(root, 'dist/fonts/inter-latin.woff2'));
    font[font.length - 1] ^= 1;
    writeFileSync(join(root, 'dist/fonts/inter-latin.woff2'), font);
    assert.deepEqual(staleFiles(build(root), root), ['dist/fonts/inter-latin.woff2']);
  });

  it('refuses CSS, HTML or Markdown injection through every manifest font field (allowlist)', () => {
    for (const [field, set] of FIELDS) {
      for (const payload of [...PAYLOADS, '<script>x</script>', 'a`b', 'a | b', 'a\nb', '', 42, null]) {
        const root = copyPackage();
        const data = JSON.parse(readFileSync(join(root, 'components.manifest.json'), 'utf8'));
        set(data.fonts, payload);
        writeFileSync(join(root, 'components.manifest.json'), JSON.stringify(data));
        assert.throws(() => build(root), /components\.manifest\.json fonts: bad /, `${field}: ${JSON.stringify(payload)}`);
      }
    }
    for (const payload of PAYLOADS) {
      assert.doesNotMatch(payload, SAFE_TEXT);
      assert.doesNotMatch(payload, SAFE_PROSE);
    }
    // The shipped texts fit.
    for (const s of manifest.fonts.stylesheets) assert.match(s.use, SAFE_TEXT);
    assert.match(manifest.fonts.description, SAFE_PROSE);
  });

  it('refuses a package version that is not plain x.y.z before writing it into the fonts CSS', () => {
    for (const version of PAYLOADS) {
      const root = copyPackage();
      const pkgJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      pkgJson.version = version;
      writeFileSync(join(root, 'package.json'), JSON.stringify(pkgJson));
      assert.throws(() => build(root), /package\.json: bad version/, version);
      assert.throws(() => loadSources(root), /package\.json: bad version/, 'checked in loadSources, before any output');
    }
  });

  it('refuses symbolic links for font, licence and record files', () => {
    for (const file of ['fonts/plus-jakarta-sans-latin-ext.woff2', 'fonts/OFL-PlusJakartaSans.txt', 'fonts/OFL-Fraunces.txt', 'fonts/SOURCES.json', 'fonts/fallbacks.json']) {
      const root = copyPackage();
      const real = join(root, `${file}.real`);
      writeFileSync(real, readFileSync(join(root, file)));
      unlinkSync(join(root, file));
      symlinkSync(real, join(root, file));
      assert.throws(() => build(root), /must be a regular file, not a symbolic link/, file);
    }
  });

  it('treats a symbolic link in dist/ as stale, even with the same content', () => {
    const root = copyPackage();
    assert.equal(main([], { root, ...quiet }), 0);
    const file = join(root, 'dist/masks/check.svg');
    writeFileSync(`${file}.real`, readFileSync(file));
    unlinkSync(file);
    symlinkSync(`${file}.real`, file);
    assert.ok(staleFiles(build(root), root).includes('dist/masks/check.svg'));
  });

  it('refuses a licence text that does not match its sha256 in fonts/SOURCES.json', () => {
    const root = copyPackage();
    writeFileSync(join(root, 'fonts/OFL-Inter.txt'), `${readFileSync(join(root, 'fonts/OFL-Inter.txt'), 'utf8')}\nExtra terms.\n`);
    assert.throws(() => build(root), /fonts\/OFL-Inter\.txt does not match its licence sha256/);
  });

  it('fails --check on files in dist/fonts/ or dist/masks/ that the build does not produce', () => {
    const root = copyPackage();
    assert.equal(main([], { root, ...quiet }), 0);
    assert.deepEqual(extraFiles(build(root), root), []);
    writeFileSync(join(root, 'dist/fonts/evil.css'), '@import "https://evil.example/a.css";');
    writeFileSync(join(root, 'dist/masks/extra.svg'), '<svg/>');
    assert.deepEqual(extraFiles(build(root), root), ['dist/fonts/evil.css', 'dist/masks/extra.svg']);
    const errors = [];
    assert.equal(main(['--check'], { root, ...quiet, error: m => errors.push(m) }), 1);
    assert.match(errors[0], /files the build does not produce[\s\S]*dist\/fonts\/evil\.css[\s\S]*dist\/masks\/extra\.svg/);
    assert.deepEqual(extraFiles(new Map(), join(root, 'no-such-folder')), []);
  });

  it('refuses a font whose recorded --unicodes argument or subset differs from the manifest', () => {
    const edits = [
      ['manifest range changed', (m, src) => { m.fonts.subsets[1].unicodeRange = m.fonts.subsets[1].unicodeRange.replace('U+A720-A7FF', 'U+A720-A7FE'); }],
      ['recorded range changed', (m, src) => { const a = src.families[0].files[0].arguments; a[a.findIndex(x => x.startsWith('--unicodes='))] = '--unicodes=U+0000-00FF'; }],
      ['two --unicodes', (m, src) => { src.families[0].files[0].arguments.push('--unicodes=U+0000-10FFFF'); }],
      ['no --unicodes', (m, src) => { src.families[0].files[0].arguments = src.families[0].files[0].arguments.filter(x => !x.startsWith('--unicodes=')); }],
      ['no arguments', (m, src) => { delete src.families[2].files[3].arguments; }],
      ['subset name swapped', (m, src) => { src.families[1].files[0].subset = 'latin-ext'; }],
    ];
    for (const [label, edit] of edits) {
      const root = copyPackage();
      const m = JSON.parse(readFileSync(join(root, 'components.manifest.json'), 'utf8'));
      const src = JSON.parse(readFileSync(join(root, 'fonts/SOURCES.json'), 'utf8'));
      edit(m, src);
      writeFileSync(join(root, 'components.manifest.json'), JSON.stringify(m));
      writeFileSync(join(root, 'fonts/SOURCES.json'), JSON.stringify(src));
      assert.throws(() => build(root), /was not made with the latin(-ext)? unicode-range in components\.manifest\.json .*Re-run scripts\/fonts-prepare\.mjs/, label);
    }
  });

  it('accepts only the manifest\'s strict unicode-range form in a fonts stylesheet, and the generated CSS passes', () => {
    const shipped = new Map([['dist/fonts/a.woff2', Buffer.from('x')]]);
    const face = range => `@font-face {\n  font-family: "A";\n  src: url("fonts/a.woff2") format("woff2");\n  unicode-range: ${range};\n}\n`;
    for (const ok of ['U+0000-00FF', 'U+0000-00FF, U+0131, U+10FFFF', manifest.fonts.subsets[0].unicodeRange, manifest.fonts.subsets[1].unicodeRange]) {
      assert.doesNotThrow(() => assertFontFaceOnly('dist/fonts.css', face(ok), shipped), ok);
    }
    for (const bad of ['u+0000-00ff', 'U+00??', 'U+0-FF', 'U+0000-00FF,U+0131', 'U+0000-00FF,  U+0131', 'U+0000-00ff', 'U+1234567', 'U+0000-00FF url(x)']) {
      assert.throws(() => assertFontFaceOnly('dist/fonts.css', face(bad), shipped), /unexpected value for unicode-range/, bad);
    }
    for (const [path, css] of [...outputs].filter(([p]) => isFontsCss(p))) assert.doesNotThrow(() => assertFontFaceOnly(path, css, outputs), path);
  });

  it('refuses a font file that does not match fonts/SOURCES.json', () => {
    const root = copyPackage();
    const font = readFileSync(join(root, 'fonts/fraunces-italic-latin-ext.woff2'));
    font[100] ^= 1;
    writeFileSync(join(root, 'fonts/fraunces-italic-latin-ext.woff2'), font);
    assert.throws(() => build(root), /fonts\/fraunces-italic-latin-ext\.woff2 does not match its sha256 in fonts\/SOURCES\.json/);
  });

  it('refuses font manifest entries that could inject CSS or escape fonts/', () => {
    const cases = [
      [f => { f.families[0].family = 'Inter"; } body { x: y'; }, /bad family name/],
      [f => { f.families[0].faces[0].file = 'fonts/../x.woff2'; }, /bad font file/],
      [f => { f.families[0].faces[0].file = 'https://cdn.test/x.woff2'; }, /bad font file/],
      [f => { f.families[0].faces[0].weight = '100 900; color: red'; }, /bad face weight/],
      [f => { f.families[0].faces[0].style = 'oblique'; }, /bad face style/],
      [f => { f.families[0].fallback.regular = ['Arial") , url("https://x.test/a']; }, /bad local font name/],
      [f => { f.families[0].licence = '../OFL.txt'; }, /bad licence file/],
      [f => { f.families[0].preload = 'fonts/other.woff2'; }, /preloads a file it does not declare/],
      [f => { f.stylesheets[0].file = '../fonts.css'; }, /bad stylesheet name/],
      [f => { f.stylesheets[0].families = ['Comic Sans']; }, /unknown family/],
      // unicode-range: only the strict manifest form reaches the CSS.
      [f => { f.subsets[0].unicodeRange = 'U+0000-00FF; } body { x: y'; }, /bad unicode-range of subset latin/],
      [f => { f.subsets[0].unicodeRange = 'U+00??'; }, /bad unicode-range of subset latin/],
      [f => { f.subsets[0].unicodeRange = 'u+0000-00ff'; }, /bad unicode-range of subset latin/],
      [f => { f.subsets[0].unicodeRange = 'U+0000-00FF,U+0131'; }, /bad unicode-range of subset latin/],
      [f => { f.subsets[0].unicodeRange = 'U+00FF-0000'; }, /bad unicode-range of subset latin.*out of order, reversed/],
      [f => { f.subsets[0].unicodeRange = 'U+0100, U+0041'; }, /bad unicode-range of subset latin.*out of order/],
      [f => { f.subsets[0].unicodeRange = 'U+0041, U+0041'; }, /bad unicode-range of subset latin.*out of order/],
      [f => { f.subsets[0].unicodeRange = 'U+110000'; }, /beyond U\+10FFFF/],
      [f => { f.subsets[0].unicodeRange = `U+0041${', U+0042'.repeat(400)}`; }, /at most 2000 characters/],
      // Subsets may not overlap: a Latin page must never download a latin-ext file.
      [f => { f.subsets[1].unicodeRange = 'U+00E0-0130'; }, /bad subset latin-ext overlaps another subset at U\+E0/],
      [f => { f.subsets[1].name = 'latin'; }, /bad subset name latin, declared twice/],
      [f => { f.subsets = []; }, /bad.*no subsets/],
      [f => { f.families[0].faces[1].subset = 'cyrillic'; }, /bad face subset "cyrillic"/],
      // Every style needs exactly one file per subset, all with one weight range.
      [f => { f.families[1].faces.pop(); }, /Plus Jakarta Sans normal needs exactly one file per subset/],
      [f => { f.families[1].faces[1].subset = 'latin'; }, /Plus Jakarta Sans normal needs exactly one file per subset/],
      [f => { f.families[1].faces[1].weight = '300 700'; }, /Plus Jakarta Sans normal files need the same weight range/],
      [f => { f.families[1].faces.forEach(face => { face.style = 'italic'; }); }, /Plus Jakarta Sans has no normal face/],
    ];
    for (const [edit, error] of cases) {
      const root = copyPackage();
      const data = JSON.parse(readFileSync(join(root, 'components.manifest.json'), 'utf8'));
      edit(data.fonts);
      writeFileSync(join(root, 'components.manifest.json'), JSON.stringify(data));
      assert.throws(() => build(root), error);
    }
    const root = copyPackage();
    const data = JSON.parse(readFileSync(join(root, 'fonts/fallbacks.json'), 'utf8'));
    delete data.fonts.Georgia;
    writeFileSync(join(root, 'fonts/fallbacks.json'), JSON.stringify(data));
    assert.throws(() => build(root), /no metrics for Georgia/);
  });
});

// A small cascade for the root element in light or dark mode (no media queries):
// enough to prove which tokens block wins, by specificity and then source order.
function rootCascade(cssText, attrs, property) {
  const body = cssText.slice(cssText.indexOf('@layer tokens {'));
  const blocks = [];
  let depth = 0;
  let start = 0;
  for (let i = body.indexOf('{') + 1; i < body.length; i += 1) {
    if (body[i] === '{') { if (depth === 0) start = i; depth += 1; }
    if (body[i] === '}') {
      if (depth === 0) break;
      depth -= 1;
      if (depth === 0) {
        const head = body.slice(body.lastIndexOf('}', start) + 1, start).trim();
        const head2 = head.slice(Math.max(head.lastIndexOf(';'), -1) + 1).trim();
        if (!head2.startsWith('@')) blocks.push({ selectors: head2.split(',').map(x => x.trim()), body: body.slice(start + 1, i) });
      }
    }
  }
  const matches = selector => {
    if (/\s/.test(selector.replace(/\[[^\]]*\]/g, ''))) return null; // descendant: never the root
    let spec = 0;
    let rest = selector;
    const parts = [
      [/^:where\(:root\)/, () => 0],
      [/^:root/, () => 1],
      [/^:not\(\[([\w-]+)="([^"]*)"\]\)/, m => (attrs[m[1]] !== m[2] ? 1 : null)],
      [/^\[([\w-]+)="([^"]*)"\]/, m => (attrs[m[1]] === m[2] ? 1 : null)],
      [/^\[([\w-]+)\]/, m => (m[1] in attrs ? 1 : null)],
    ];
    while (rest) {
      const part = parts.find(([re]) => re.test(rest));
      if (!part) throw new Error(`unsupported selector ${selector}`);
      const m = part[0].exec(rest);
      const value = part[1](m);
      if (value === null) return null;
      spec += value;
      rest = rest.slice(m[0].length);
    }
    return spec;
  };
  let winner = null;
  blocks.forEach((block, order) => {
    const decl = new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+);`).exec(block.body);
    if (!decl) return;
    for (const selector of block.selectors) {
      const spec = matches(selector);
      if (spec !== null && (!winner || spec > winner.spec || (spec === winner.spec && order >= winner.order))) winner = { spec, order, value: decl[1].trim(), selector };
    }
  });
  return winner;
}

describe('defaults do not depend on source order', () => {
  function cssWithDefaults(accent, character) {
    const dir = mkdtempSync(join(tmpdir(), 'ob-ds-defaults-'));
    temps.push(dir);
    cpSync(join(PACKAGE_DIR, 'tokens'), dir, { recursive: true });
    for (const [file, group, value] of [['accents.tokens.json', 'accent', accent], ['characters.tokens.json', 'character', character]]) {
      const data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      data[group].$extensions['com.onebitforward'].default = value;
      writeFileSync(join(dir, file), JSON.stringify(data));
    }
    const m = loadTokens(readTokenFiles(dir));
    assert.equal(m.defaults.accent, accent);
    return { css: buildTokensCss(m), m };
  }

  for (const [label, pick] of [['first (as shipped)', list => list[0]], ['last', list => list.at(-1)]]) {
    it(`every accent and character applies on the root when the default is the ${label}`, () => {
      const { css: tokens, m } = cssWithDefaults(pick(model.accents), pick(model.characters));
      const accentValue = name => tokens.match(new RegExp(`\\[data-accent="${name}"\\][^{]*\\{[^}]*--ob-color-accent: ([^;]+);`))[1];
      const characterValue = name => tokens.match(new RegExp(`\\[data-character="${name}"\\][^{]*\\{[^}]*--ob-control-height: ([^;]+);`))[1];
      for (const accent of m.accents) {
        for (const mode of [{}, { 'data-theme': 'light' }]) {
          const win = rootCascade(tokens, { 'data-accent': accent, ...mode }, '--ob-color-accent');
          assert.equal(win.value, accentValue(accent), `${accent} ${JSON.stringify(mode)}: won by ${win.selector}`);
        }
        const dark = rootCascade(tokens, { 'data-accent': accent, 'data-theme': 'dark' }, '--ob-color-accent');
        assert.match(dark.selector, new RegExp(accent === m.defaults.accent ? '^:root\\[data-theme="dark"\\]$' : `\\[data-accent="${accent}"\\]`), `${accent} dark`);
      }
      for (const character of m.characters) {
        const win = rootCascade(tokens, { 'data-character': character }, '--ob-control-height');
        assert.equal(win.value, characterValue(character), `${character}: won by ${win.selector}`);
      }
      assert.equal(rootCascade(tokens, {}, '--ob-color-accent').value, accentValue(m.defaults.accent));
      assert.equal(rootCascade(tokens, {}, '--ob-control-height').value, characterValue(m.defaults.character));
    });
  }
});

describe('public API contract', () => {
  const baseline = JSON.parse(readFileSync(join(PACKAGE_DIR, 'api-baseline.json'), 'utf8'));
  const current = publicNames(loadSources());

  it('keeps every public name in api-baseline.json (deprecate with a replacement before removing)', () => {
    for (const kind of ['tokens', 'classes']) {
      const now = new Set(current[kind]);
      const missing = baseline[kind].filter(name => !now.has(name));
      assert.deepEqual(missing, [], `${kind} disappeared. Restore them, or list them under deprecated.${kind} with a replacement and keep them as aliases.`);
      const added = current[kind].filter(name => !baseline[kind].includes(name));
      assert.deepEqual(added, [], `${kind} added: add them to api-baseline.json and the CHANGELOG.`);
    }
  });

  it('keeps every public font stylesheet and family name in api-baseline.json', () => {
    const sheets = manifest.fonts.stylesheets.map(s => s.file).sort();
    const families = manifest.fonts.families.flatMap(f => [f.family, f.fallback.family]).sort();
    assert.deepEqual(baseline.fonts.stylesheets.filter(name => !sheets.includes(name)), [], 'a font stylesheet disappeared');
    assert.deepEqual(baseline.fonts.families.filter(name => !families.includes(name)), [], 'a font family disappeared');
    assert.deepEqual(sheets, baseline.fonts.stylesheets, 'font stylesheets added: add them to api-baseline.json and the CHANGELOG');
    assert.deepEqual(families, baseline.fonts.families, 'font families added: add them to api-baseline.json and the CHANGELOG');
  });

  it('keeps deprecated names working as aliases, with replacements that exist', () => {
    for (const kind of ['tokens', 'classes']) {
      const now = new Set(current[kind]);
      for (const [name, replacement] of Object.entries(baseline.deprecated[kind])) {
        assert.ok(now.has(name), `deprecated ${name} must stay as an alias`);
        assert.ok(now.has(replacement), `replacement ${replacement} for ${name} must exist`);
      }
    }
    const rules = JSON.parse(outputs.get('dist/validate-rules.json'));
    assert.deepEqual(rules.deprecated, baseline.deprecated);
  });

  it('versions the package, the manifest and the generated files', () => {
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(JSON.parse(outputs.get('dist/tokens.json')).version, pkg.version);
    assert.equal(JSON.parse(outputs.get('dist/validate-rules.json')).version, pkg.version);
    const changelog = readFileSync(join(PACKAGE_DIR, 'CHANGELOG.md'), 'utf8');
    const release = changelog.indexOf(`\n## ${pkg.version}\n`);
    assert.ok(release !== -1 && changelog.indexOf('\n### Breaking\n', release) !== -1, 'CHANGELOG lists this version with a Breaking section');
    assert.equal(LAYERS, '@layer reset, tokens, base, components, utilities, product;');
  });

  it('exports the documented entry points, and the root stays small and framework-free', async () => {
    for (const key of ['.', './html', './theme', './validate', './tokens.json', './manifest']) assert.ok(pkg.exports[key], key);
    const root = await import('../index.mjs');
    const html = await import('../html.mjs');
    assert.equal(root.VERSION, pkg.version);
    assert.equal(root.button, html.button);
    assert.ok(!Object.keys(root).some(k => /react|component/i.test(k)));
  });
});

describe('vendorable validator', () => {
  it('runs from a copy of dist/ alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ob-ds-vendor-'));
    temps.push(dir);
    const vendor = join(dir, 'vendor');
    mkdirSync(vendor);
    for (const [path, content] of outputs) if (path.startsWith('dist/')) { mkdirSync(join(vendor, path.slice(5), '..'), { recursive: true }); writeFileSync(join(vendor, path.slice(5)), content); }
    mkdirSync(join(dir, 'app'));
    writeFileSync(join(dir, 'app', 'ok.html'), '<html data-accent="teal"><button type="button" class="ob-button ob-button--primary">Go</button></html>\n');
    writeFileSync(join(dir, 'app', 'bad.css'), '.a { color: #000; --ob-color-accent: red; }\n');
    const run = args => spawnSync(process.execPath, [join(vendor, 'validate.mjs'), ...args], { cwd: dir, encoding: 'utf8' });
    const ok = run(['app/ok.html']);
    assert.equal(ok.status, 0, ok.stderr);
    const bad = run(['app']);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /app\/bad\.css:1: raw-colour/);
    assert.match(bad.stderr, /app\/bad\.css:1: token-override/);
    assert.doesNotMatch(readFileSync(join(vendor, 'validate.mjs'), 'utf8'), /from '\.\.?\/(?!validate-rules)/);
    // The vendored copy skips exactly its own files, so a folder of only those checks nothing.
    const own = run(['vendor']);
    assert.equal(own.status, 2);
    assert.match(own.stderr, /no supported files found/);
    // An edited vendored file is no longer "its own" and gets checked.
    writeFileSync(join(vendor, 'tokens.css'), '.a { color: red; }\n');
    const edited = run(['vendor']);
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /vendor\/tokens\.css:1: raw-colour/);
  });

  function vendorInto(folder) {
    mkdirSync(folder, { recursive: true });
    for (const [path, content] of outputs) if (path.startsWith('dist/')) { mkdirSync(join(folder, path.slice(5), '..'), { recursive: true }); writeFileSync(join(folder, path.slice(5)), content); }
  }

  it('checks the whole repository when vendored at the repository root', () => {
    const repo = mkdtempSync(join(tmpdir(), 'ob-ds-root-'));
    temps.push(repo);
    vendorInto(repo);
    writeFileSync(join(repo, 'app.css'), 'a{color:red}\n');
    const result = spawnSync(process.execPath, ['validate.mjs', '.'], { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /^app\.css:1: raw-colour/m);
    assert.doesNotMatch(result.stderr, /validate\.mjs:|tokens\.css:|design-system\.css:/);
    assert.match(result.stdout, /Checked 1 file\./);
  });

  it('is not fooled by a components.manifest.json at the root when vendored at <repo>/dist', () => {
    const repo = mkdtempSync(join(tmpdir(), 'ob-ds-dist-'));
    temps.push(repo);
    vendorInto(join(repo, 'dist'));
    writeFileSync(join(repo, 'components.manifest.json'), '{}');
    writeFileSync(join(repo, 'package.json'), '{"name":"some-product"}');
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src', 'app.css'), 'a{color:red}\n');
    const result = spawnSync(process.execPath, [join('dist', 'validate.mjs'), '.'], { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /^src\/app\.css:1: raw-colour/m);
    assert.match(result.stdout, /Checked 1 file\./);
  });
});


describe('CSP-strict hosts', () => {
  const masks = [...outputs].filter(([path]) => path.startsWith('dist/masks/'));

  it('ships each mask as a plain shape-only SVG file: no script, no style, no link, no entity', () => {
    assert.deepEqual(masks.map(([p]) => p).sort(), manifest.masks.map(m => `dist/${m.file}`).sort());
    for (const [path, svg] of masks) {
      assert.match(svg, SAFE_MASK, path);
      assert.doesNotMatch(svg, /script|style|href|on[a-z]+=|<!|&|url\(|foreignObject|xlink|data:/i, path);
      assert.ok(svg.length < 400, path);
    }
    for (const bad of [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script></svg>\n',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path onload="alert(1)" d="M0 0"/></svg>\n',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="x"><path d="M0 0"/></svg>\n',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><use href="https://evil.test/x.svg#a"/></svg>\n',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0" fill="url(https://evil.test/#p)"/></svg>\n',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>@import "x"</style><path d="M0 0"/></svg>\n',
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0"/></svg>\n',
    ]) {
      assert.doesNotMatch(bad, SAFE_MASK);
      assert.throws(() => assertCspSafe(new Map([['dist/masks/x.svg', bad]])), /plain shape-only SVG/);
    }
  });

  it('has no data: URL in any shipped or gallery stylesheet, and the build refuses one', () => {
    const dataUrl = /(?:url|src|image-set)\(\s*(?:["']\s*)?data:|["']\s*data:/i;
    for (const [path, content] of outputs) if (path.endsWith('.css')) assert.doesNotMatch(content, dataUrl, path);
    for (const file of ['demo/gallery.css']) assert.doesNotMatch(readFileSync(join(PACKAGE_DIR, file), 'utf8'), dataUrl, file);
    assert.doesNotMatch(gallery, /(?:href|src)="data:/i);
    for (const bad of ['.a{mask:url("data:image/svg+xml,x")}', '.a{background:url( data:image/png;base64,AA)}', ".a{background:image-set('data:x' 1x)}",
      '.a{background:image-set(url(a.png) 1x, "data:x" 2x)}', '@import "data:text/css,x";', '@import url(data:text/css,x);', '.a{background:url("da\\\nta:x")}', '.a{mask:-webkit-image-set(url( data:x) 1x)}']) {
      assert.throws(() => assertCspSafe(new Map([['dist/components.css', bad]])), /data: URL/, bad);
    }
    // Strict on purpose for our own CSS: a quoted "data:" anywhere in a file with @import would also be refused.
    assert.doesNotThrow(() => assertCspSafe(new Map([['dist/x.css', '.a{content:"data: none"}'], ['dist/x.js', 'url(data:x)']])));
    // Since 0.3.0 shipped CSS may not @import at all.
    assert.throws(() => assertCspSafe(new Map([['dist/y.css', '@import url(/a.css);']])), /@import/);
  });

  it('keeps every 0.2.0 build pattern linear on about 1 MB of hostile input', () => {
    const MB = 1024 * 1024;
    const time = fn => { const started = performance.now(); fn(); return performance.now() - started; };
    for (const css of [`url(${' '.repeat(MB)}`, `url(${'\n'.repeat(MB)}`, 'image-set('.repeat(100000), `@import${'" '.repeat(MB / 2)}`, 'url(" '.repeat(MB / 5), '\\\n'.repeat(MB / 2)]) {
      assert.ok(time(() => cssHasDataUrl(css)) < 1000);
    }
    const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"';
    for (const svg of [`${head}${' fill="a"'.repeat(MB / 9)}`, `${head}${' stroke="a a a'.repeat(MB / 14)}`, `${head}><path${' d="0"'.repeat(MB / 6)}`, `${head}>${'<path d="0"/>'.repeat(MB / 13)}</svg>`, `${head} fill="${' '.repeat(MB)}`]) {
      assert.ok(time(() => SAFE_MASK.test(svg)) < 1000);
    }
  });

  it('points every mask at a file next to the stylesheet, through a property a host can repoint', () => {
    for (const file of ['dist/components.css', 'dist/design-system.css']) {
      const content = outputs.get(file);
      assert.doesNotMatch(content, /@font-face/, `${file}: fonts load from their own stylesheet`);
      for (const m of manifest.masks) {
        assert.ok(content.includes(`mask: var(${m.property}, url("${m.file}"))`), `${file}: ${m.name}`);
        assert.ok(content.includes(`-webkit-mask: var(${m.property}, url("${m.file}"))`), `${file}: ${m.name}`);
      }
      const urls = [...content.matchAll(/url\(\s*["']?([^"')]+)/g)].map(x => x[1]);
      assert.deepEqual([...new Set(urls)].sort(), manifest.masks.map(m => m.file).sort(), file);
    }
    // The gallery loads ../dist/design-system.css, so masks/ resolves to dist/masks/.
    assert.match(gallery, /<link rel="stylesheet" href="\.\.\/dist\/design-system\.css">/);
    assert.deepEqual(hostProperties(manifest), ['--ob-mask-chevron', '--ob-mask-check', '--ob-mask-separator']);
  });

  it('documents the file layout a strict host serves, and loads the scripts externally', () => {
    assert.match(guide, /## How a CSP-strict host serves the files/);
    assert.match(guide, /default-src 'self'/);
    for (const m of manifest.masks) assert.ok(guide.includes(`/design-system/${m.file}`), m.file);
    for (const file of ['copy.js', 'theme-switch.js', 'theme-init.js', 'icons.svg']) assert.ok(guide.includes(`/design-system/${file}`), file);
    assert.match(gallery, /<script src="\.\.\/dist\/copy\.js" defer><\/script>/);
    assert.match(gallery, /<script src="\.\.\/dist\/theme-switch\.js" defer><\/script>/);
    assert.equal(outputs.get('dist/copy.js'), readFileSync(join(PACKAGE_DIR, 'src/copy.js'), 'utf8'));
    for (const file of ['dist/copy.js', 'dist/theme-switch.js']) assert.ok(JSON.parse(outputs.get('dist/validate-rules.json')).files[file.slice(5)], file);
    for (const m of manifest.masks) assert.ok(JSON.parse(outputs.get('dist/validate-rules.json')).files[m.file], m.file);
  });

  it('records the package version in the manifest and exports the new files', () => {
    assert.equal(manifest.version, pkg.version);
    assert.equal(pkg.exports['./copy.js'], './dist/copy.js');
    assert.equal(pkg.exports['./theme-switch.js'], './dist/theme-switch.js');
    assert.equal(pkg.exports['./masks/*'], './dist/masks/*');
  });
});

describe('links in running text', () => {
  const components = outputs.get('dist/components.css');
  const contexts = ['p', 'li', 'dd', 'blockquote', 'figcaption', 'caption', '.ob-prose', '.ob-callout__text', '.ob-field__hint', '.ob-check__body'];
  const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

  it('underlines an ob-link in every running-text context the docs name, and the bare-link rule covers the same ones', () => {
    const rules = [...components.matchAll(/:where\(([^)]*\.ob-prose[^)]*)\) \.ob-link/g)].map(m => m[1].split(',').map(x => x.trim()));
    assert.equal(rules.length, 2, 'rest and hover/focus rules');
    for (const list of rules) for (const c of contexts) assert.ok(list.includes(c), `ob-link context ${c}`);
    const bare = [...css.matchAll(/:where\(([^)]*\.ob-prose[^)]*)\) a:where/g)].map(m => m[1].split(',').map(x => x.trim()));
    assert.ok(bare.length >= 3);
    for (const list of bare) for (const c of [...contexts, 'td', 'th']) assert.ok(list.includes(c), `bare link context ${c}`);
  });

  it('keeps links in headings plain, for ob-link and for bare links', () => {
    const bare = [...css.matchAll(/ a:where\(:not\(\[class\]\):not\(([^)]*)\)\)/g)].map(m => m[1]);
    assert.ok(bare.length >= 3);
    for (const sel of bare) for (const h of headings) assert.ok(sel.includes(`${h} a`), `bare link in ${h}`);
    for (const h of headings) assert.ok(components.includes(`${h} *`), `ob-link in ${h}`);
  });
});

describe('bundled fonts', () => {
  const fonts = manifest.fonts;
  const sources = JSON.parse(readFileSync(join(PACKAGE_DIR, 'fonts/SOURCES.json'), 'utf8'));
  const sheets = [...outputs].filter(([path]) => isFontsCss(path));
  const hex = data => createHash('sha256').update(data).digest('hex');
  const recorded = new Map(sources.families.flatMap(f => f.files.map(file => [file.file, file])));

  it('emits one stylesheet per manifest entry, outside design-system.css', () => {
    assert.deepEqual(sheets.map(([p]) => p).sort(), fonts.stylesheets.map(s => `dist/${s.file}`).sort());
    assert.deepEqual(sheets.map(([p]) => p).sort(), ['dist/fonts-editorial.css', 'dist/fonts-inter.css', 'dist/fonts-soft.css', 'dist/fonts.css']);
    for (const c of model.characters) assert.equal(fonts.stylesheets.filter(s => s.characters.includes(c)).length, 1, c);
  });

  it('points every url() in the fonts CSS at a shipped file whose hash matches SOURCES.json', () => {
    for (const [path, css] of sheets) {
      const urls = [...css.matchAll(/url\(([^)]*)\)/g)].map(m => m[1]);
      assert.ok(urls.length > 0, path);
      for (const quoted of urls) {
        const url = JSON.parse(quoted);
        assert.match(url, FONT_FILE, `${path}: ${url}`);
        const shipped = outputs.get(`dist/${url}`);
        assert.ok(Buffer.isBuffer(shipped), `${path}: ${url} is built`);
        assert.ok(existsSync(join(PACKAGE_DIR, 'dist', url)), `${path}: dist/${url} is committed`);
        const name = url.slice('fonts/'.length);
        assert.equal(hex(shipped), recorded.get(name)?.sha256Shipped, `${url} matches SOURCES.json`);
        assert.equal(hex(readFileSync(join(PACKAGE_DIR, url))), recorded.get(name).sha256Shipped, `fonts/${name} matches SOURCES.json`);
      }
      assert.doesNotMatch(css, /data:|https?:|\/\/(?!\s)|@import/i, path);
      assert.equal(cssHasDataUrl(css), false, path);
    }
  });

  it('loads only the families each character uses: a crisp product never downloads Fraunces', () => {
    const familiesIn = css => [...new Set([...css.matchAll(/url\("fonts\/([a-z-]+?)(?:-italic)?-latin(?:-ext)?\.woff2"\)/g)].map(m => m[1]))].sort();
    assert.deepEqual(familiesIn(outputs.get('dist/fonts-inter.css')), ['inter']);
    assert.deepEqual(familiesIn(outputs.get('dist/fonts-soft.css')), ['inter', 'plus-jakarta-sans']);
    assert.deepEqual(familiesIn(outputs.get('dist/fonts-editorial.css')), ['fraunces', 'inter']);
    assert.deepEqual(familiesIn(outputs.get('dist/fonts.css')), ['fraunces', 'inter', 'plus-jakarta-sans']);
    // Every character's heading and text tokens resolve to a bundled family in its stylesheet.
    for (const c of model.characters) {
      const sheet = fonts.stylesheets.find(x => x.characters.includes(c));
      for (const role of ['display', 'ui']) assert.ok(sheet.families.includes(typefaceOf(model, manifest, c, role)), `${c} ${role}`);
    }
  });

  it('keeps the Inter features off soft headings, and on in crisp and editorial as before', () => {
    const tokens = outputs.get('dist/tokens.css');
    const value = c => { const block = tokens.slice(tokens.indexOf(`[data-character="${c}"]`)); return /--ob-font-features-display: ([^;]+);/.exec(block)[1]; };
    assert.equal(value('soft'), 'normal');
    assert.equal(value('crisp'), '"cv11", "ss01"');
    assert.equal(value('editorial'), '"cv11", "ss01"');
    const all = outputs.get('dist/design-system.css');
    const displayRules = all.split('}').filter(rule => /font-family: var\(--ob-font-display\)/.test(rule));
    assert.ok(displayRules.length >= 3);
    for (const rule of displayRules) assert.match(rule, /font-feature-settings: var\(--ob-font-features-display\);/);
    const soft = id => model.list.find(t => t.id === `character.soft.${id}`).value;
    assert.deepEqual([soft('letter-spacing.heading'), soft('letter-spacing.display'), soft('font-weight.display')], [0, -0.01, 700]);
  });

  it('refuses a character whose typeface no bundled family provides', () => {
    const edited = structuredClone(manifest);
    edited.fonts.families = edited.fonts.families.filter(f => f.family !== 'Plus Jakarta Sans');
    assert.throws(() => typefaceOf(model, edited, 'soft', 'display'), /The soft character uses --ob-font-family-rounded for display, which no bundled font family provides/);
  });

  it('declares each face once per subset, with that subset\'s unicode-range, and no subset overlaps another', () => {
    const ranges = fonts.subsets.map(x => unicodeRanges(x.unicodeRange));
    for (const [i, a] of ranges.entries()) {
      for (const b of ranges.slice(i + 1)) for (const [s1, e1] of a) for (const [s2, e2] of b) assert.ok(e1 < s2 || e2 < s1, `overlap at U+${s1.toString(16)}`);
    }
    for (const [path, css] of sheets) {
      for (const face of css.split('@font-face').slice(1).filter(x => /src: url\(/.test(x))) {
        const file = /url\("([^"]+)"\)/.exec(face)[1];
        const declared = fonts.families.flatMap(f => f.faces).find(x => x.file === file);
        const subset = fonts.subsets.find(x => x.name === declared.subset);
        assert.ok(face.includes(`unicode-range: ${subset.unicodeRange};`), `${path}: ${file}`);
        assert.ok(file.endsWith(`-${subset.name}.woff2`), `${file} is named after its subset`);
      }
    }
    assert.deepEqual(fonts.subsets.map(x => x.name), ['latin', 'latin-ext']);
    // The Director's locale: Romanian letters with comma below are in latin-ext, â and î in latin.
    const ext = unicodeRanges(fonts.subsets[1].unicodeRange);
    for (const ch of 'ăĂșȘțȚşţąłźżčřőű') assert.ok(inRanges(ext, ch.codePointAt(0)), ch);
    const latin = unicodeRanges(fonts.subsets[0].unicodeRange);
    for (const ch of 'âîÂÎ€–—“”‘’→×−…') assert.ok(inRanges(latin, ch.codePointAt(0)), ch);
  });

  it('declares swap, the real weight range of each file, and only standard axes', () => {
    for (const [path, css] of sheets) {
      for (const face of css.split('@font-face').slice(1)) {
        if (/src: url\(/.test(face)) {
          assert.match(face, /font-display: swap;/, path);
          const file = /url\("([^"]+)"\)/.exec(face)[1];
          const { axes } = fontDetails(outputs.get(`dist/${file}`));
          assert.match(face, new RegExp(`font-weight: ${axes.wght.min} ${axes.wght.max};`), `${path}: ${file}`);
          assert.match(face, /font-style: (normal|italic);/);
          assert.doesNotMatch(face, /font-variation-settings/, 'extra axes stay at their defaults');
          assert.match(face, /unicode-range: U\+[0-9A-F]{4}/, path);
        } else {
          assert.match(face, /src: local\("[^"]+"\)(, local\("[^"]+"\))*;/, path);
          for (const d of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) assert.match(face, new RegExp(`${d}: \\d+\\.\\d\\d%;`), `${path}: ${d}`);
        }
      }
    }
  });

  it('derives the fallback overrides from the shipped files and the recorded fallback metrics', () => {
    const fallbacks = JSON.parse(readFileSync(join(PACKAGE_DIR, 'fonts/fallbacks.json'), 'utf8'));
    const inter = fontMetrics(readFileSync(join(PACKAGE_DIR, 'fonts/inter-latin.woff2')));
    // Inter is measured at its default instance (wght 400), the body text weight.
    assert.equal(fallbacks.web.Inter.averageAdvance, inter.averageAdvance);
    assert.deepEqual(Object.keys(fallbacks.web).sort(), fonts.families.map(f => f.family).sort());
    for (const f of fonts.families) {
      const web = { ...fontMetrics(readFileSync(join(PACKAGE_DIR, f.faces[0].file))), averageAdvance: fallbacks.web[f.family].averageAdvance };
      const o = fallbackOverrides(web, fallbacks.fonts[f.fallback.metrics]);
      const css = outputs.get('dist/fonts.css');
      assert.ok(css.includes(`size-adjust: ${o.sizeAdjust};\n  ascent-override: ${o.ascentOverride};\n  descent-override: ${o.descentOverride};\n  line-gap-override: ${o.lineGapOverride};`), f.family);
      const size = Number.parseFloat(o.sizeAdjust);
      assert.ok(size > 95 && size < 115, `${f.family} size-adjust ${o.sizeAdjust} is plausible`);
    }
    // The tokens list the fallback straight after the web font.
    const tokens = JSON.parse(outputs.get('dist/tokens.json')).tokens;
    assert.match(tokens.find(t => t.name === 'font.family.sans').value, /^"Inter", "Inter Fallback", /);
    assert.match(tokens.find(t => t.name === 'font.family.serif').value, /^"Fraunces", "Fraunces Fallback", /);
    assert.match(tokens.find(t => t.name === 'font.family.rounded').value, /^"Plus Jakarta Sans", "Plus Jakarta Sans Fallback", /);
  });

  it('records the provenance of every shipped file: official repository, tag, commit, upstream file, shipped bytes', () => {
    const shippedFiles = readdirSync(join(PACKAGE_DIR, 'fonts')).filter(n => /\.(woff2|ttf|otf|woff)$/.test(n)).sort();
    assert.deepEqual([...recorded.keys()].sort(), shippedFiles);
    const official = { Inter: 'https://github.com/rsms/inter', Fraunces: 'https://github.com/undercasetype/Fraunces', 'Plus Jakarta Sans': 'https://github.com/tokotype/PlusJakartaSans' };
    assert.deepEqual(sources.families.map(f => f.family).sort(), Object.keys(official).sort());
    for (const f of sources.families) {
      assert.equal(f.repository, official[f.family], f.family);
      assert.match(f.commit, /^[0-9a-f]{40}$/);
      assert.match(f.tag, /^v?\d+\.\d+(\.\d+)?$/);
      assert.match(f.asset.sha256, /^[0-9a-f]{64}$/);
      assert.equal(f.licence.reservedFontName, null);
      assert.match(f.released, /^\d{4}-\d\d-\d\d$/);
      for (const u of f.upstream) {
        assert.match(u.sha256, /^[0-9a-f]{64}$/, u.name);
        assert.ok(u.path.startsWith(`${f.asset.name}: `), `${u.name} comes from the release asset`);
        assert.ok(Number.isInteger(u.bytes) && u.bytes > 0, u.name);
      }
      for (const file of f.files) {
        assert.ok(f.upstream.some(u => u.name === file.upstream), `${file.file} names its upstream file`);
        assert.equal(file.bytes, readFileSync(join(PACKAGE_DIR, 'fonts', file.file)).length, file.file);
      }
      // The licence ships verbatim next to the files, in fonts/ and in dist/fonts/.
      const licence = readFileSync(join(PACKAGE_DIR, 'fonts', f.licence.file), 'utf8');
      assert.equal(hex(licence), f.licence.sha256);
      assert.equal(outputs.get(`dist/fonts/${f.licence.file}`), licence);
      assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/);
      assert.ok(licence.startsWith(`Copyright`) && licence.includes(`(${f.repository})`), `${f.family}: the licence names the official repository`);
      assert.doesNotMatch(licence.slice(0, licence.indexOf('This Font Software')), /Reserved Font Name/, `${f.family}: no Reserved Font Name`);
    }
    for (const f of fonts.families) assert.ok(sources.families.some(s => s.family === f.family), f.family);
    assert.equal(sources.notShipped, undefined, 'every planned family ships');
    assert.equal(fonts.pending, undefined);
  });

  it('refuses a fonts stylesheet that points anywhere but a shipped file in fonts/', () => {
    const font = Buffer.from('wOF2');
    const ok = new Map([['dist/fonts/a.woff2', font], ['dist/fonts.css', '@font-face { font-family: "A"; src: url("fonts/a.woff2") format("woff2"); }']]);
    assert.doesNotThrow(() => assertCspSafe(ok));
    for (const css of ['@font-face { src: url("https://cdn.test/a.woff2"); }', '@font-face { src: url("fonts/missing.woff2"); }', '@font-face { src: url(fonts/a.woff2); }',
      '@font-face { src: url("../a.woff2"); }', '@font-face { src: url("fonts/a.woff2"), url(\'//x.test/a\'); }']) {
      assert.throws(() => assertCspSafe(new Map([['dist/fonts/a.woff2', font], ['dist/fonts-x.css', css]])), /fonts-x\.css/, css);
    }
    assert.equal(isFontsCss('dist/fonts.css'), true);
    assert.equal(isFontsCss('dist/fonts-editorial.css'), true);
    assert.equal(isFontsCss('dist/design-system.css'), false);
    assert.equal(isFontsCss('dist/fonts/x.css'), false);
  });

  it('accepts only @font-face blocks with font-face descriptors in a fonts stylesheet', () => {
    for (const [path, css] of sheets) assert.doesNotThrow(() => assertFontFaceOnly(path, css), path);
    const face = '@font-face {\n  font-family: "Inter";\n  src: url("fonts/a.woff2") format("woff2");\n  unicode-range: U+0000-00FF, U+0131;\n}\n';
    assert.doesNotThrow(() => assertFontFaceOnly('dist/fonts.css', `/* a comment */\n${face}/* b */${face}`));
    const bad = [
      ...PAYLOADS.map(p => `/* ${p} */\n${face}`),
      `@import "https://evil.example/a.css";\n${face}`,
      `${face}body { display: none }`,
      `@media screen { ${face} }`,
      '@font-face { font-family: X; @import "x"; }',
      '@font-face { color: red; }',
      '@font-face { --x: y; }',
      '@font-face { font-family: "X\\22 }"; }',
      '@font-face { src: url("fonts/a.woff2"); ',
      '@font-face src: x;',
      `/* unterminated ${face}`,
      '@font-face { font-family: X } @font-palette-values --x { }',
      '@font-face { font-family: X; src: local(X) } @charset "utf-8";',
      '@font-face { font-family }',
      "@font-face { font-family: 'X'; }",
      // "/*" inside a string is not a comment: the rule after the block is seen.
      '@font-face { font-family: "/*"; } body{display:none} /* */ }',
      '@font-face { font-family: "a\nb"; }',
      '@font-face { font-family: "abc',
    ];
    for (const css of bad) assert.throws(() => assertFontFaceOnly('dist/fonts-x.css', css), /dist\/fonts-x\.css: .*A fonts stylesheet may hold only @font-face blocks/, css);
    // assertCspSafe runs it on every fonts stylesheet.
    assert.throws(() => assertCspSafe(new Map([['dist/fonts.css', `/* ${PAYLOADS[1]} */`]])), /may hold only @font-face/);
    assert.equal(stripCssComments('a/*x*/b/**/c'), 'a b c');
    assert.equal(stripCssComments('a "/*" b /* c */'), 'a "/*" b  ');
    assert.equal(stripCssComments("'\\'' x"), "'\\'' x");
  });

  it('holds fonts stylesheets to an exact grammar: no other function, no other letter case', () => {
    const font = Buffer.from('wOF2');
    const outs = css => new Map([['dist/fonts.css', css], ['dist/fonts/a.woff2', font]]);
    const ok = '@font-face {\n  font-family: "A";\n  src: url("fonts/a.woff2") format("woff2"), local("Arial Bold");\n  font-weight: 100 599;\n  font-style: italic;\n  font-display: swap;\n  size-adjust: 107.32%;\n  unicode-range: U+0000-00FF, U+0131;\n}\n';
    assert.doesNotThrow(() => assertCspSafe(outs(ok)));
    // The gate's payloads, then every function that could load or compute something.
    const src = [
      'URL(//evil.com/a.woff2) format("woff2")',
      'url("fonts/a.woff2") format("woff2"), uRl(//evil.com/a.woff2)',
      'url( "fonts/a.woff2") format("woff2")',
      'url(fonts/a.woff2) format("woff2")',
      'url("fonts/a.woff2") FORMAT("woff2")',
      'url("fonts/a.woff2") format("woff2") tech(variations)',
      'url("fonts/a.woff2") format("woff2") !important',
      'url("fonts/missing.woff2") format("woff2")',
      'url("../a.woff2") format("woff2")',
      'url("https://evil.example/a.woff2") format("woff2")',
      'local("//evil.com/x")',
      'LOCAL("Arial")',
      ...['src', 'image-set', 'var', 'env', 'attr', 'Url', 'u\\72l', 'ｕｒｌ'].map(fn => `${fn}("fonts/a.woff2") format("woff2")`),
    ];
    for (const value of src) assert.throws(() => assertCspSafe(outs(`@font-face { font-family: "A"; src: ${value}; }`)), /fonts\.css: (src must be|src points at)/, value);
    const descriptors = [
      ['font-family', ['A', "'A'", '"A" , "B"', 'var(--x)', '"a:b"', '"A\\22"', 'env(x)']],
      ['font-weight', ['bold', '100 900 1000', 'calc(100)', '1000', '099']],
      ['font-style', ['oblique', 'italic 10deg', 'Italic']],
      ['font-display', ['block', 'var(--d)']],
      ['size-adjust', ['107%', '107.32', 'calc(1%)', '-1.00%', '1000.00%']],
      ['unicode-range', ['U+0000-00FF,', 'U+0000-00FF; x', 'attr(x)', 'U+1234567']],
    ];
    for (const [property, values] of descriptors) {
      for (const value of values) {
        assert.throws(() => assertFontFaceOnly('dist/fonts.css', `@font-face { font-family: "A"; src: local("A"); ${property}: ${value}; }`), /dist\/fonts\.css: /, `${property}: ${value}`);
      }
    }
  });

  it('holds the other shipped stylesheets to exact mask url()s in any letter case, with no escapes', () => {
    const svg = outputs.get('dist/masks/check.svg');
    const outs = css => new Map([['dist/components.css', css], ['dist/masks/check.svg', svg]]);
    assert.doesNotThrow(() => assertCspSafe(outs('.a { mask: var(--ob-mask-check, url("masks/check.svg")); }')));
    for (const css of ['.a { mask: URL(//evil.com/x.svg) }', '.a { mask: uRl("masks/check.svg") }', '.a { mask: url("masks/check.svg"), Url(https://evil.example/a) }',
      '.a { mask: u\\72l(//evil.com/x) }', '.a { mask: \\75rl(x) }', '.a { content: "\\2014" }', '.a { mask: url("masks/missing.svg") }', '.a { mask: url(masks/check.svg) }',
      '@IMPORT "x.css";', '.a { background: Image-Set("a.png" 1x) }', '.a { mask: url("https://evil.example/masks/check.svg") }',
      '.a { background: image("a.png") }', '.a { background: IMAGE("https://evil.example/a.png") }', '.a { mask: src("https://evil.example/a") }', '.a { mask: SRC(x) }', '.a { mask: Src( "x" ) }',
      '@font-face { font-family: "X"; src: local("X"); }', '@FONT-FACE { font-family: "X" }', '@layer x { @Font-Face { font-family: "X" } }']) {
      assert.throws(() => assertCspSafe(outs(css)), /components\.css/, css);
    }
    assert.throws(() => assertPlainCss('dist/x.css', '.a{mask:url("masks/check.svg")}'), /not a shipped mask file/);
    assert.throws(() => assertPlainCss('dist/x.css', '.a{background:image("a.png")}'), /uses src\(\) or image\(\)/);
    assert.throws(() => assertPlainCss('dist/x.css', '@font-face{font-family:"X"}'), /declares @font-face/);
    // Longer names that only end in image or src are not loading functions.
    assert.doesNotThrow(() => assertPlainCss('dist/x.css', '.a{border-image:none;mask-image:none;--my-src:1;list-style-image:none}'));
    for (const css of ['image('.repeat((1024 * 1024) / 6), `.a{${'x-src'.repeat((1024 * 1024) / 5)}(`]) {
      const started = performance.now();
      try { assertPlainCss('dist/x.css', css); } catch { /* refused or accepted, quickly */ }
      assert.ok(performance.now() - started < 1000);
    }
    const MB1 = 1024 * 1024;
    for (const css of ['url('.repeat(MB1 / 4), 'URL("masks/'.repeat(MB1 / 11), `url("${'a'.repeat(MB1)}`]) {
      const started = performance.now();
      assert.throws(() => assertPlainCss('dist/x.css', css));
      assert.ok(performance.now() - started < 1000);
    }
  });

  it('keeps the fonts build patterns linear on about 1 MB of hostile input', () => {
    const MB0 = 1024 * 1024;
    const timed = fn => { const started = performance.now(); try { fn(); } catch { /* refused */ } return performance.now() - started; };
    for (const css of ['/*'.repeat(MB0 / 2), '"'.repeat(MB0), `"${'\\'.repeat(MB0)}`, '"/*'.repeat(MB0 / 3), `/*${' '.repeat(MB0)}`, '@font-face{'.repeat(MB0 / 11), `@font-face{${'a:b;'.repeat(MB0 / 4)}}`, `@font-face{src:${'"'.repeat(MB0)}}`, `@font-face{${' '.repeat(MB0)}`, ' '.repeat(MB0)]) {
      assert.ok(timed(() => assertFontFaceOnly('dist/fonts.css', css)) < 1000);
    }
    for (const text of ['a'.repeat(MB0), ` ${'-'.repeat(MB0)}`, '('.repeat(MB0)]) assert.ok(timed(() => { SAFE_TEXT.test(text); SAFE_PROSE.test(text); }) < 1000);
    const MB = 1024 * 1024;
    const time = fn => { const started = performance.now(); fn(); return performance.now() - started; };
    for (const css of [`url("${' '.repeat(MB)}`, 'url("('.repeat(MB / 6), `url("${'"'.repeat(MB)}`]) {
      assert.ok(time(() => { try { assertCspSafe(new Map([['dist/fonts.css', css]])); } catch { /* refused */ } }) < 1000);
    }
    for (const name of [`fonts/${'a-'.repeat(MB / 2)}.woff2`, `fonts/${'a'.repeat(MB)}`, `${'fonts'.repeat(MB / 5)}.css`]) {
      assert.ok(time(() => { FONT_FILE.test(name); isFontsCss(`dist/${name}`); }) < 1000);
    }
  });

  it('documents how a product serves, loads and preloads the fonts', () => {
    assert.match(guide, /## Fonts/);
    for (const s of fonts.stylesheets) assert.ok(guide.includes(`\`${s.file}\``), s.file);
    for (const f of fonts.families) for (const face of f.faces) assert.ok(guide.includes(`/design-system/${face.file}`), face.file);
    assert.match(guide, /<link rel="preload" href="\/design-system\/fonts\/inter-latin\.woff2" as="font" type="font\/woff2" crossorigin>/);
    assert.doesNotMatch(guide, /inter-variable/);
    for (const x of fonts.subsets) assert.ok(guide.includes(`| \`${x.name}\` | ${x.use} | \`${x.unicodeRange}\` |`), x.name);
    assert.match(guide, /an English page loads only the `latin` files/);
    assert.match(guide, /`font\/woff2`/);
    assert.match(guide, /font-src 'self'/);
    assert.match(guide, /\| `crisp` \| `fonts-inter\.css` \| Inter \|/);
    assert.match(guide, /\| `editorial` \| `fonts-editorial\.css` \| Inter, Fraunces \|/);
    assert.match(guide, /\| `soft` \| `fonts-soft\.css` \| Inter, Plus Jakarta Sans \|/);
    assert.match(guide, /\| Plus Jakarta Sans 2\.7\.1 \| Headings in the soft character\. \| `fonts\/plus-jakarta-sans-latin\.woff2` \(normal, latin\), `fonts\/plus-jakarta-sans-latin-ext\.woff2` \(normal, latin-ext\) \| 200–800 \|/);
    assert.doesNotMatch(guide, /not bundled/);
    assert.match(guide, /remote-font/);
  });

  it('loads every family in the gallery and shows a Typefaces card per character', () => {
    assert.match(gallery, /<link rel="preload" href="\.\.\/dist\/fonts\/inter-latin\.woff2" as="font" type="font\/woff2" crossorigin>\n<link rel="stylesheet" href="\.\.\/dist\/fonts\.css">\n<link rel="stylesheet" href="\.\.\/dist\/design-system\.css">/);
    assert.match(gallery, /<section class="demo-section" id="foundation-typefaces" data-foundation="typefaces">/);
    assert.ok(gallery.includes('<li><a href="#foundation-typefaces">Typefaces</a></li>'));
    for (const c of model.characters) assert.match(gallery, new RegExp(`<article class="demo-typeface" data-character="${c}" data-typeface-display="[^"]+">`), c);
    assert.match(gallery, /data-character="editorial" data-typeface-display="Fraunces"/);
    assert.match(gallery, /data-character="soft" data-typeface-display="Plus Jakarta Sans">\n    <p class="demo-typeface__label"><code>soft<\/code> Headings: Plus Jakarta Sans\. Text: Inter\.<\/p>/);
    assert.doesNotMatch(gallery, /not bundled/);
    // Romanian and Polish lines exercise the latin-ext files in every card.
    assert.equal(gallery.match(/<p class="demo-typeface__locale" lang="ro">[^\n]*Știință și țară[^\n]*ăâîșț ĂÂÎȘȚ/g).length, model.characters.length);
    assert.equal(gallery.match(/<p class="demo-typeface__locale" lang="pl">[^\n]*Zażółć gęślą jaźń/g).length, model.characters.length);
  });

  it('lists the fonts stylesheets and files as a vendored copy\'s own files, and exports them', () => {
    const files = JSON.parse(outputs.get('dist/validate-rules.json')).files;
    for (const s of fonts.stylesheets) assert.ok(files[s.file], s.file);
    for (const f of fonts.families) for (const face of f.faces) assert.ok(files[face.file], face.file);
    for (const key of ['./fonts.css', './fonts-inter.css', './fonts-soft.css', './fonts-editorial.css']) assert.equal(pkg.exports[key], `./dist/${key.slice(2)}`);
    assert.equal(pkg.exports['./fonts/*'], './dist/fonts/*');
    assert.ok(pkg.files.includes('dist/'));
  });
});
