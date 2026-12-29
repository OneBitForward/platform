import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { build, main, PACKAGE_DIR, staleFiles, tokenCatalogue } from '../scripts/build.mjs';
import { loadTokens, readTokenFiles } from '../lib/tokens.mjs';

const outputs = build();
const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'components.manifest.json'), 'utf8'));
const model = loadTokens(readTokenFiles(join(PACKAGE_DIR, 'tokens')));
const css = outputs.get('dist/design-system.css');
const gallery = outputs.get('demo/index.html');
const guide = outputs.get('dist/AGENT-GUIDE.md');
const manifestClasses = new Set(manifest.components.flatMap(c => [...c.classes, ...Object.values(c.variants).flat()]));
const cssClasses = new Set([...outputs.get('dist/components.css').replace(/url\([^)]*\)/g, '').matchAll(/\.(ob-[\w-]+)/g)].map(m => m[1]));
const temps = [];
after(() => temps.forEach(dir => rmSync(dir, { recursive: true, force: true })));

describe('build output', () => {
  it('is deterministic', () => {
    const again = build();
    assert.deepEqual([...again.keys()], [...outputs.keys()]);
    for (const [path, content] of outputs) assert.equal(again.get(path), content, path);
    assert.doesNotMatch([...outputs.values()].join('\n'), /\b20\d\d-\d\d-\d\dT\d\d:/); // no timestamps
  });

  it('is committed and up to date (run npm run design-system:build after changing tokens or src)', () => {
    assert.deepEqual(staleFiles(outputs), []);
  });

  it('declares the cascade layers in order and makes no external requests', () => {
    for (const file of ['dist/tokens.css', 'dist/components.css', 'dist/design-system.css']) {
      assert.ok(outputs.get(file).includes('@layer reset, tokens, base, components, utilities;'), file);
    }
    for (const [path, content] of outputs) {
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
    const known = new Set(tokenCatalogue(model).map(t => t.cssName));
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
    for (const path of ['tokens', 'src', 'components.manifest.json']) cpSync(join(PACKAGE_DIR, path), join(dir, path), { recursive: true });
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
  });
});
