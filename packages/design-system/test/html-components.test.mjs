// Renderers added in 0.2.0: command block, stat tiles, check rows, navigation and theme switch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import {
  check, checkBadge, checkGroup, checkList, CHECK_STATUSES, command, copyButton, COPY_SIZES, nav, navItem, navStatus, NAV_STATUSES, safeHref, stat, statGrid, STAT_STATUSES, themeSwitch,
} from '../html.mjs';
import * as root from '../index.mjs';
import { loadRules, validateSource } from '../validate.mjs';

const rules = loadRules();
const valid = html => assert.deepEqual(validateSource(html, 'render.html', rules), []);
const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'components.manifest.json'), 'utf8'));
const example = (name, variant) => manifest.components.find(c => c.name === name).examples.find(e => e.variant === variant).html;

describe('0.2.0 renderers', () => {
  it('are exported from the package root', () => {
    for (const name of ['copyButton', 'command', 'stat', 'statGrid', 'check', 'checkBadge', 'checkList', 'checkGroup', 'navStatus', 'navItem', 'nav', 'themeSwitch', 'safeHref']) {
      assert.equal(typeof root[name], 'function', name);
    }
  });

  it('render copy buttons: icon only with a required name, or icon and a constant label, in three sizes', () => {
    const labelled = copyButton({ id: 'copy-url', text: 'https://example.com/a?b="c"&d' });
    assert.equal(labelled, '<span class="ob-copy"><button type="button" class="ob-copy__button" id="copy-url" data-ob-copy-text="https://example.com/a?b=&quot;c&quot;&amp;d" aria-describedby="copy-url-tip"><span class="ob-copy__glyph"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-copy"/></svg><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-check"/></svg></span><span class="ob-copy__label">Copy</span></button><span class="ob-tooltip__bubble ob-copy__tip" role="tooltip" id="copy-url-tip"></span><span class="ob-copy__status ob-visually-hidden" role="status"></span></span>');
    const icon = copyButton({ id: 'k', target: 'order-id', iconOnly: true, name: 'Copy order <ID>', size: 'sm' });
    assert.match(icon, /class="ob-copy__button ob-copy__button--icon ob-copy__button--sm" id="k" data-ob-copy-target="order-id" aria-label="Copy order &lt;ID&gt;" aria-describedby="k-tip">/);
    assert.doesNotMatch(icon, /ob-copy__label/);
    assert.match(copyButton({ id: 'l', text: 'x', size: 'lg', context: 'invite <link>' }), /ob-copy__button--lg[\s\S]*<span class="ob-visually-hidden"> invite &lt;link&gt;<\/span>/);
    assert.match(copyButton({ id: 'n', text: 42 }), /data-ob-copy-text="42"/);
    assert.deepEqual([...COPY_SIZES], ['sm', 'md', 'lg']);
    assert.throws(() => copyButton({ id: 'a' }), /exactly one/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', target: 'y' }), /exactly one/);
    assert.throws(() => copyButton({ id: 'a', target: 'not an id' }), /target/);
    assert.throws(() => copyButton({ id: 'a', text: {} }), /must be a string/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', iconOnly: true }), /needs a name/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', iconOnly: true, name: '  ' }), /needs a name/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', size: 'xl' }), TypeError);
    assert.throws(() => copyButton({ text: 'x' }), /needs an id/);
    // The visible label is the same word in every state, so the button never changes width.
    for (const size of COPY_SIZES) {
      const html = copyButton({ id: `s-${size}`, text: 'x', size });
      assert.equal(html.match(/<span class="ob-copy__label">([^<]*)<\/span>/)[1], 'Copy');
      valid(html);
      valid(copyButton({ id: `i-${size}`, text: 'x', size, iconOnly: true, name: 'Copy x' }));
    }
    valid(labelled);
    for (const variant of ['inline', 'label', 'icon', 'table', 'field', 'copied', 'failed', 'disabled']) valid(example('copy', variant));
  });

  it('render the command block with a copy button that targets exactly the command text', () => {
    const html = command('npm ci', { id: 'cmd-install', label: 'Install dependencies' });
    assert.equal(html, example('command', 'default'));
    assert.match(html, /<button type="button" class="ob-copy__button ob-copy__button--sm" id="cmd-install-copy" data-ob-copy-target="cmd-install-code" aria-describedby="cmd-install-copy-tip">/);
    assert.match(html, /<code class="ob-command__code" id="cmd-install-code">npm ci<\/code>/);
    assert.match(html, /<span class="ob-visually-hidden"> command: Install dependencies<\/span>/);
    assert.match(command('x', { id: 'w', wrap: true }), /^<div class="ob-command ob-command--wrap">/);
    assert.match(command('x', { id: 'w', wrap: 'yes' }), /^<div class="ob-command">/);
    // The text is kept exactly (leading newline and markup included) so the copy is exact.
    assert.match(command('\n<b>&\'"</b>', { id: 'e' }), /<code class="ob-command__code" id="e-code">\n&lt;b&gt;&amp;&#39;&quot;&lt;\/b&gt;<\/code>/);
    assert.throws(() => command('x', {}), /needs an id/);
    assert.throws(() => command('x', { id: 'a b' }), /needs an id/);
    assert.throws(() => command('x', { id: '1a' }), /needs an id/);
    assert.throws(() => command(undefined, { id: 'a' }), /command text/);
    valid(html);
    for (const variant of ['wrap', 'copied', 'failed']) valid(example('command', variant));
  });

  it('render stat tiles as plain tiles, filter buttons and links', () => {
    assert.equal(stat({ label: 'Skipped', value: 0 }), '<div class="ob-stat"><span class="ob-stat__label">Skipped</span><span class="ob-stat__value">0</span></div>');
    assert.equal(stat({ label: 'Warnings', value: 3, status: 'warning', pressed: true }),
      '<button type="button" class="ob-stat ob-stat--warning" aria-pressed="true"><span class="ob-stat__label"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-warn"/></svg>Warnings</span><span class="ob-stat__value">3</span></button>');
    assert.match(stat({ label: 'All', value: 1, pressed: false, disabled: true }), /aria-pressed="false" disabled>/);
    assert.match(stat({ label: 'Open', value: 7, href: '?status=open', current: true }), /^<a class="ob-stat" href="\?status=open" aria-current="true">/);
    assert.doesNotMatch(stat({ label: 'Open', value: 7, href: '#x', current: 'yes' }), /aria-current/);
    assert.match(stat({ label: 'A', value: 1, pressed: 'true' }), /^<div /); // only real booleans make a button
    for (const status of STAT_STATUSES) valid(stat({ label: 'x', value: 1, status, pressed: false }));
    assert.throws(() => stat({ label: 'x', status: 'pending' }), TypeError);
    assert.throws(() => stat({ value: 1 }), /needs a label/);
    assert.equal(statGrid([{ label: 'A', value: 1 }]), '<ul class="ob-stat-grid"><li><div class="ob-stat"><span class="ob-stat__label">A</span><span class="ob-stat__value">1</span></div></li></ul>');
    assert.throws(() => statGrid('nope'), /needs a list/);
    for (const variant of ['static', 'filter', 'link']) valid(example('stat', variant));
  });

  it('render check rows with an icon and a word for every status, inside a native disclosure', () => {
    const words = { pass: 'Pass', warn: 'Warning', fail: 'Fail', 'needs-you': 'Needs you', info: 'Info' };
    const icons = { pass: 'pass', warn: 'warn', fail: 'fail', 'needs-you': 'user', info: 'info' };
    for (const status of CHECK_STATUSES) {
      const badge = checkBadge(status);
      assert.match(badge, new RegExp(`<use href="#ob-icon-${icons[status]}"/></svg>${words[status]}</span>$`), status);
    }
    assert.equal(checkBadge('info'), '<span class="ob-badge"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-info"/></svg>Info</span>');
    assert.throws(() => checkBadge('pending'), TypeError);
    const row = check({ status: 'fail', title: 'Branch protection', trailing: { status: 'needs-you' }, what: 'W', why: 'Y', fix: 'F', open: true });
    assert.match(row, /^<details class="ob-check" open>\n  <summary class="ob-check__summary"><span class="ob-badge ob-badge--danger">/);
    assert.match(row, /<span class="ob-check__title">Branch protection<\/span><span class="ob-check__meta"><span class="ob-badge ob-badge--info">/);
    for (const h of ['What this checks', 'Why it matters', 'How to fix it']) assert.match(row, new RegExp(`<h4 class="ob-check__heading">${h}</h4>`));
    assert.match(check({ title: 'Nothing' }), /No further details\./);
    assert.match(check({ title: 'x', fix: '', command: { id: 'c', text: 'go' } }), /How to fix it<\/h4><div class="ob-command">/);
    assert.match(check({ title: 'x', what: 'w', headingLevel: 5 }), /<h5 class="ob-check__heading">/);
    assert.throws(() => check({ title: 'x', headingLevel: 1 }), TypeError);
    assert.throws(() => check({ title: 'x', headingLevel: '4><script>' }), TypeError);
    assert.throws(() => check({}), /needs a title/);
    const group = checkGroup({ id: 'g', title: 'Repo', checks: [{ title: 'a', what: 'w' }] });
    assert.match(group, /<section class="ob-check-group" aria-labelledby="g">/);
    assert.match(group, /<h3 class="ob-check-group__title" id="g">Repo<\/h3><span class="ob-count">1<span class="ob-visually-hidden"> check<\/span><\/span>/);
    assert.match(group, /<h4 class="ob-check__heading">/);
    assert.match(checkGroup({ id: 'g', title: 'R', checks: [{ title: 'a' }, { title: 'b' }], headingLevel: 2 }), /2<span class="ob-visually-hidden"> checks/);
    assert.throws(() => checkGroup({ id: 'g', title: 'R', checks: [], headingLevel: 6 }), TypeError);
    assert.throws(() => checkGroup({ title: 'R', checks: [] }), /needs an id/);
    assert.throws(() => checkGroup({ id: 'g', checks: [] }), /needs a title/);
    assert.match(checkList([{ title: 'a' }]), /^<ul class="ob-check-list">\n<li><details class="ob-check">/);
    valid(row);
    valid(group);
    valid(example('check', 'group'));
  });

  it('render navigation with status indicators that always have a text alternative', () => {
    assert.equal(navStatus('warn'), '<span class="ob-nav__status ob-nav__status--warn" role="img" aria-label="Warning"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-warn"/></svg></span>');
    for (const status of NAV_STATUSES) assert.match(navStatus(status, ''), /aria-label="[A-Z][\w ]+"/, status);
    assert.match(navStatus('fail', '2 failing'), /aria-label="2 failing"/);
    assert.throws(() => navStatus('red'), TypeError);
    const item = navItem({ href: '/health', label: 'Health', icon: 'pass', status: 'fail', children: [{ href: '/health/studio', label: 'Studio', current: true, status: 'ok', children: [{ href: '/deeper', label: 'Ignored' }] }] });
    assert.match(item, /^<li class="ob-nav__item"><a class="ob-nav__link" href="\/health">/);
    assert.match(item, /<ul class="ob-nav__sub"><li><a class="ob-nav__link" href="\/health\/studio" aria-current="page">Studio<span class="ob-nav__status ob-nav__status--ok"/);
    assert.doesNotMatch(item, /deeper/); // one level of sub-items only
    assert.equal(navItem({ href: '#a', label: 'A' }), '<li><a class="ob-nav__link" href="#a">A</a></li>');
    assert.throws(() => navItem({ href: '#a' }), /needs a label/);
    assert.throws(() => navItem({ href: '#a', label: 'A', icon: 'rocket' }), TypeError);
    assert.throws(() => nav({ items: [] }), /accessible label/);
    const html = nav({ label: 'Console', heading: 'Studio', items: [{ href: '#a', label: 'A', status: 'unknown' }] });
    assert.match(html, /^<nav aria-label="Console"><p class="ob-nav__heading">Studio<\/p><ul class="ob-nav"><li>/);
    valid(html);
    valid(item);
    valid(example('navigation', 'status'));
  });

  it('render the theme switch as a fieldset of native radios with the saved value checked', () => {
    assert.equal(themeSwitch({ name: 'theme-demo' }), example('theme-switch', 'default'));
    assert.equal(themeSwitch({ name: 'theme-demo-regular', compact: false }), example('theme-switch', 'regular'));
    const html = themeSwitch({ value: 'dark', legend: 'Mode <x>' });
    assert.match(html, /^<fieldset class="ob-segmented ob-segmented--compact ob-theme-switch">\n  <legend>Mode &lt;x&gt;<\/legend>/);
    assert.match(html, /name="ob-theme" value="dark" checked>/);
    assert.equal((html.match(/ checked/g) ?? []).length, 1);
    assert.throws(() => themeSwitch({ value: 'sepia' }), TypeError);
    assert.throws(() => themeSwitch({ name: 'a b' }), TypeError);
    assert.throws(() => themeSwitch({ name: '"x' }), TypeError);
    valid(html);
  });

  it('accept only safe link targets', () => {
    for (const ok of ['/health', 'health/studio', '#top', '?status=fail', 'https://example.com/a?b=c#d', 'http://localhost:3000/', 'mailto:team@example.com', '//cdn.example.com/x', './a:b']) assert.equal(safeHref(ok), ok, ok);
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:x', 'javascript\u0000:x', 'data:text/html,<script>', 'vbscript:x', 'file:///etc/passwd',
      '\\\\evil\\share', '/\\evil.com', 'https://a b', '', 'x'.repeat(2049), null, 5, { toString: () => '/ok' }, ['/ok']]) {
      assert.throws(() => safeHref(bad), TypeError, String(bad).slice(0, 40));
    }
  });
});

// Hostile strings in every parameter of every new renderer, unknown keys and a polluted prototype.
describe('0.2.0 renderers under attack', () => {
  const HOSTILE = [
    '"><img src=x onerror=alert(1)>',
    "' onmouseover='alert(1)",
    '</code></pre><script>alert(1)</script>',
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(document.domain)',
    'data:text/html;base64,PHNjcmlwdD4=',
    '" autofocus onfocus="alert(1)',
    'x" onclick="y',
    '__proto__',
    'constructor',
    '<svg onload=alert(1)>',
    '&lt;script&gt;',
    { toString: () => '" autofocus onfocus="alert(1)' },
    ['"', '<b>'],
    { __proto__: { label: '<img>' } },
    JSON.parse('{"__proto__": {"label": "\\"><x>", "status": "fail\\" onclick=\\"x"}}'),
  ];
  const ATTRIBUTES = new Set(['class', 'type', 'role', 'id', 'name', 'value', 'href', 'disabled', 'checked', 'open', 'data-ob-copy-target', 'data-ob-copy-text',
    'aria-describedby', 'aria-hidden', 'aria-pressed', 'aria-current', 'aria-label', 'aria-labelledby']);
  const TAGS = new Set(['div', 'span', 'button', 'svg', 'use', 'pre', 'code', 'a', 'ul', 'li', 'details', 'summary', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'section', 'nav', 'fieldset', 'legend', 'label', 'input']);
  const UNKNOWN = ['role', 'type', 'class', 'style', 'onclick', 'onerror', 'kind', 'variant', 'aria', 'srcdoc', 'formaction', '"><x y="', 'constructor', '__proto__', 'toString', 'valueOf'];
  const renderers = {
    command: [o => command(o.text ?? 'npm ci', { id: 'c', ...o }), ['text', 'id', 'label', 'wrap']],
    copyText: [o => copyButton({ id: 'c', text: 't', ...o }), ['id', 'text', 'iconOnly', 'name', 'context', 'size']],
    copyTarget: [o => copyButton({ id: 'c', target: 'x', ...o }), ['id', 'target', 'iconOnly', 'name', 'context', 'size']],
    copyIcon: [o => copyButton({ id: 'c', text: 't', iconOnly: true, name: 'Copy', ...o }), ['id', 'text', 'name', 'size']],
    stat: [o => stat({ label: 'L', ...o }), ['label', 'value', 'status', 'pressed', 'href', 'current', 'disabled']],
    statButton: [o => stat({ label: 'L', pressed: false, ...o }), ['label', 'value', 'status', 'disabled']],
    statLink: [o => stat({ label: 'L', href: '/x', ...o }), ['label', 'value', 'href', 'current']],
    statGrid: [o => statGrid([{ label: 'L', ...o }]), ['label', 'value', 'status', 'pressed', 'href']],
    checkBadge: [o => checkBadge(o.status ?? 'info', o.label), ['status', 'label']],
    check: [o => check({ title: 'T', ...o }), ['status', 'title', 'label', 'trailing', 'what', 'why', 'fix', 'command', 'open', 'headingLevel']],
    checkTrailing: [o => check({ title: 'T', trailing: o }), ['status', 'label']],
    checkCommand: [o => check({ title: 'T', command: { id: 'c', text: 't', ...o } }), ['id', 'text', 'label']],
    checkList: [o => checkList([{ title: 'T', ...o }]), ['status', 'title', 'what']],
    checkGroup: [o => checkGroup({ id: 'g', title: 'G', checks: [{ title: 'T' }], ...o }), ['id', 'title', 'checks', 'headingLevel']],
    navStatus: [o => navStatus(o.status ?? 'ok', o.label), ['status', 'label']],
    navItem: [o => navItem({ href: '/x', label: 'L', ...o }), ['href', 'label', 'icon', 'current', 'status', 'statusLabel', 'children']],
    navChild: [o => navItem({ href: '/x', label: 'L', children: [{ href: '/y', label: 'C', ...o }] }), ['href', 'label', 'icon', 'current', 'status', 'statusLabel']],
    nav: [o => nav({ label: 'N', items: [{ href: '/x', label: 'L' }], ...o }), ['label', 'heading', 'items']],
    themeSwitch: [o => themeSwitch(o), ['name', 'legend', 'value', 'compact']],
  };

  // The whole output must be known tags with known attributes and quoted values, and text without quotes.
  function assertSafe(html, context) {
    const token = /<\/?[a-z][a-z0-9]*(?:\s[a-z-]+(?:="[^"<>]*")?)*\s*\/?>|[^<>"']+/gy;
    let at = 0;
    for (let match = token.exec(html); match; match = token.exec(html)) {
      at = token.lastIndex;
      if (match[0].startsWith('<')) {
        assert.ok(TAGS.has(/^<\/?([a-z0-9]+)/.exec(match[0])[1]), `${context}: tag in ${html}`);
        for (const attr of match[0].replace(/="[^"]*"/g, '=""').matchAll(/\s([a-z-]+)(?==|\s|\/?>)/g)) assert.ok(ATTRIBUTES.has(attr[1]), `${context}: attribute ${attr[1]} in ${html}`);
        const href = /\shref="([^"]*)"/.exec(match[0]);
        if (href && !href[1].startsWith('#ob-icon-')) assert.doesNotMatch(href[1].replace(/&[a-z#0-9]+;/gi, ''), /^\s*(?:javascript|data|vbscript)/i, `${context}: href ${href[1]}`);
      }
      if (at === html.length) break;
    }
    assert.equal(at, html.length, `${context}: unparsed output at ${at}: ${html.slice(at, at + 60)}`);
  }

  function attempt(render, options, context) {
    let html;
    try {
      html = render(options);
    } catch (error) {
      assert.ok(error instanceof TypeError, `${context}: ${error}`); // refused, not rendered
      return;
    }
    assertSafe(html, context);
  }

  it('escape or refuse hostile values for every parameter, including unknown keys', () => {
    for (const [name, [render, keys]] of Object.entries(renderers)) {
      for (const key of [...keys, ...UNKNOWN]) {
        for (const value of HOSTILE) attempt(render, { [key]: value }, `${name}.${key}`);
        attempt(render, JSON.parse(`{${JSON.stringify(key)}: ${JSON.stringify('"><img>')}}`), `${name}.${key} (JSON)`);
      }
    }
  });

  it('ignore a polluted Object.prototype', () => {
    for (const [name, [render, keys]] of Object.entries(renderers)) {
      for (const key of [...keys, ...UNKNOWN.filter(k => !['__proto__', 'constructor', 'toString', 'valueOf'].includes(k))]) {
        for (const value of [...HOSTILE.slice(0, 8), true]) {
          Object.prototype[key] = value; // eslint-disable-line no-extend-native
          try {
            attempt(render, {}, `${name} with Object.prototype.${key}`);
          } finally {
            delete Object.prototype[key];
          }
        }
      }
    }
    // Polluted defaults never appear in the output.
    Object.prototype.wrap = true; // eslint-disable-line no-extend-native
    Object.prototype.pressed = true; // eslint-disable-line no-extend-native
    try {
      assert.match(command('x', { id: 'a' }), /^<div class="ob-command">/);
      assert.match(stat({ label: 'x' }), /^<div class="ob-stat">/);
    } finally {
      delete Object.prototype.wrap;
      delete Object.prototype.pressed;
    }
  });

  it("never call the caller's map, join or iterator on lists, and cap their length", () => {
    class Sneaky extends Array {
      map() { throw new Error('map called'); }
      join() { throw new Error('join called'); }
      [Symbol.iterator]() { throw new Error('iterator called'); }
    }
    assert.match(statGrid(Sneaky.from([{ label: 'A', value: 1 }])), /<span class="ob-stat__label">A<\/span>/);
    assert.match(checkList(Sneaky.from([{ title: 'T' }])), /T<\/span>/);
    assert.match(nav({ label: 'N', items: Sneaky.from([{ href: '/', label: 'H' }]) }), />H<\/a>/);
    assert.match(navItem({ href: '/', label: 'P', children: Sneaky.from([{ href: '/c', label: 'C' }]) }), />C<\/a>/);
    const huge = new Proxy([], { get: (t, k) => (k === 'length' ? 1e9 : Reflect.get(t, k)) });
    for (const render of [() => statGrid(huge), () => checkList(huge), () => checkGroup({ id: 'g', title: 'G', checks: huge }), () => nav({ label: 'N', items: huge }), () => navItem({ href: '/', label: 'P', children: huge })]) {
      assert.throws(render, /at most/);
    }
  });
});
