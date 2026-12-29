// Renderers added in 0.2.0: command block, stat tiles, check rows, navigation and theme switch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import {
  check, checkBadge, checkGroup, checkList, CHECK_STATUSES, command, copyButton, COPY_SIZES, COPY_TIPS, selectField, nav, navItem, navStatus, NAV_STATUSES, safeHref, stat, statGrid, STAT_STATUSES, themeSwitch,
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
    for (const variant of ['inline', 'label', 'icon', 'table', 'field', 'copied', 'failed', 'refused', 'disabled']) valid(example('copy', variant));
  });

  it('align the copy tooltip to the start or the end on request', () => {
    assert.deepEqual([...COPY_TIPS], ['center', 'start', 'end']);
    assert.match(copyButton({ id: 'a', text: 'x' }), /^<span class="ob-copy"><button/);
    assert.match(copyButton({ id: 'a', text: 'x', tip: 'start' }), /^<span class="ob-copy ob-copy--tip-start"><button/);
    assert.match(copyButton({ id: 'a', text: 'x', tip: 'end' }), /^<span class="ob-copy ob-copy--tip-end"><button/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', tip: 'left' }), /tooltip alignment/);
    assert.throws(() => copyButton({ id: 'a', text: 'x', tip: 'end" onclick="x' }), TypeError);
    valid(copyButton({ id: 'a', text: 'x', tip: 'end' }));
  });

  it('refuse copy text and commands with hidden or control characters or a trailing line break', () => {
    const bad = { 'RLO': 'ls\u202e', 'LRI': 'a\u2066', 'PDI': 'a\u2069', 'ZWSP': 'a\u200b', 'ZWJ': 'a\u200d', 'word joiner': 'a\u2060', 'BOM': '\ufeffa', 'NUL': 'a\u0000',
      'ESC': 'a\u001b[2J', 'DEL': 'a\u007f', 'NEL': 'a\u0085', 'CSI': 'a\u009b', 'CR': 'a\rb', 'trailing LF': 'ls\n', 'two trailing LF': 'a\n\n', 'LS': 'a\u2028', 'PS': 'a\u2029', 'soft hyphen': 'a\u00ad', 'LRM': 'a\u200e', 'ALM': 'a\u061c', 'MVS': 'a\u180e',
      'blank last line (spaces)': 'a\n  ', 'blank last line (tab)': 'a\n\t', 'whitespace then LF': 'a \n', 'emoji with variation selector': 'ok \u2764\ufe0f', 'VS16 alone': 'a\ufe0f',
      'combining grapheme joiner': 'a\u034fb', 'Hangul filler': 'a\u3164b', 'halfwidth Hangul filler': 'a\uffa0', 'tag character': 'a\u{e0041}', 'Arabic number sign (Cf)': 'a\u0600', 'braille blank': 'a\u2800b',
      'invisible times': 'a\u2062b', 'interlinear annotation': 'a\ufff9b', 'Mongolian FVS': 'a\u180bb' };
    for (const [label, text] of Object.entries(bad)) {
      assert.throws(() => command(text, { id: 'c' }), /hidden or control character/, label);
      assert.throws(() => copyButton({ id: 'c', text }), /hidden or control character/, label);
      assert.throws(() => check({ title: 't', command: { id: 'c', text } }), /hidden or control character/, label);
    }
    for (const ok of ['a\tb', 'npm ci \\\n  --omit=dev', '\nleading', 'café 東京', 'a\u00a0b', '', 'a\nb ', '\u2764 heart', 'a\u2801b']) {
      assert.match(command(ok, { id: 'c', multiline: true }), /ob-command__code/, JSON.stringify(ok));
      assert.match(copyButton({ id: 'c', text: ok }), /data-ob-copy-text/); // plain copy text keeps interior line feeds
    }
  });

  it('render one-line commands unless multiline: true, and mark multi-line ones for copy.js', () => {
    for (const text of ['npm ci\nnpm test', '\nleading', 'a\nb']) {
      assert.throws(() => command(text, { id: 'c' }), /more than one line/, JSON.stringify(text));
      assert.throws(() => command(text, { id: 'c', multiline: 'yes' }), /more than one line/);
      assert.throws(() => check({ title: 't', command: { id: 'c', text } }), /more than one line/);
    }
    const multi = command('npm ci \\\n  --omit=dev', { id: 'm', multiline: true });
    assert.match(multi, /<code class="ob-command__code" id="m-code" data-ob-copy-source data-ob-copy-multiline>/);
    assert.doesNotMatch(command('npm ci', { id: 'one' }), /multiline/);
    assert.throws(() => command('a\n', { id: 'c', multiline: true }), /blank line/);
    valid(multi);
    Object.prototype.multiline = true; // eslint-disable-line no-extend-native
    try {
      assert.throws(() => command('a\nb', { id: 'c' }), /more than one line/);
    } finally {
      delete Object.prototype.multiline;
    }
  });

  it('check the blank last line in linear time on 1 MB', () => {
    const started = performance.now();
    for (const text of [`a${'\n'.repeat(1024 * 1024)}x`, `a${' \n'.repeat(512 * 1024)}x`, `a${' '.repeat(1024 * 1024)}`]) {
      try { copyButton({ id: 'c', text }); } catch { /* refused or not, only the time matters */ }
    }
    assert.ok(performance.now() - started < 1000);
  });

  it('refuse ids that would shadow what the scripts read (DOM clobbering)', () => {
    for (const id of ['obCopy', 'obcopy', 'OBCOPY', 'createRange', 'getElementById', 'getSelection', 'addEventListener', 'querySelectorAll', 'readyState', 'documentElement', 'isSecureContext', 'clipboard', 'localStorage']) {
      assert.throws(() => copyButton({ id, text: 'x' }), /the design system scripts read that name/, id);
      assert.throws(() => copyButton({ id: 'a', target: id }), /scripts read/, id);
      assert.throws(() => command('x', { id }), /scripts read/, id);
      assert.throws(() => themeSwitch({ id }), /scripts read/, id);
      assert.throws(() => checkGroup({ id, title: 'G', checks: [] }), /scripts read/, id);
    }
    assert.match(copyButton({ id: 'obCopyButton', text: 'x' }), /id="obCopyButton"/); // only the exact names
  });

  it('render the command block with a copy button that targets exactly the command text', () => {
    const html = command('npm ci', { id: 'cmd-install', label: 'Install dependencies' });
    assert.equal(html, example('command', 'default'));
    assert.match(html, /<button type="button" class="ob-copy__button ob-copy__button--sm" id="cmd-install-copy" data-ob-copy-target="cmd-install-code" aria-describedby="cmd-install-copy-tip">/);
    assert.match(html, /<code class="ob-command__code" id="cmd-install-code" data-ob-copy-source>npm ci<\/code>/);
    assert.match(html, /<span class="ob-copy ob-copy--tip-end">/); // the button is the header's last item
    assert.match(html, /<span class="ob-visually-hidden"> command: Install dependencies<\/span>/);
    assert.match(command('x', { id: 'w', wrap: true }), /^<div class="ob-command ob-command--wrap">/);
    assert.match(command('x', { id: 'w', wrap: 'yes' }), /^<div class="ob-command">/);
    // The text is kept exactly (leading newline and markup included) so the copy is exact.
    assert.match(command('\n<b>&\'"</b>', { id: 'e', multiline: true }), /<code class="ob-command__code" id="e-code" data-ob-copy-source data-ob-copy-multiline>\n&lt;b&gt;&amp;&#39;&quot;&lt;\/b&gt;<\/code>/);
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
    assert.equal(stat({ label: 'Needs you', value: 2, status: 'needs-you' }),
      '<div class="ob-stat ob-stat--needs-you"><span class="ob-stat__label"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-user"/></svg>Needs you</span><span class="ob-stat__value">2</span></div>');
    assert.ok(STAT_STATUSES.includes('needs-you'));
  });

  it('keep stat and navigation links on the same origin unless external: true', () => {
    for (const href of ['https://evil.test/', '//evil.test/', 'mailto:a@b.test', 'http://x.test']) {
      assert.throws(() => stat({ label: 'L', href }), /same-origin/, href);
      assert.throws(() => navItem({ href, label: 'L' }), /same-origin/, href);
      assert.throws(() => navItem({ href: '/a', label: 'L', children: [{ href, label: 'C' }] }), /same-origin/, href);
      assert.throws(() => nav({ label: 'N', items: [{ href, label: 'L' }] }), /same-origin/, href);
      assert.throws(() => stat({ label: 'L', href, external: 'yes' }), /same-origin/, href); // only true opts in
    }
    assert.match(stat({ label: 'L', href: 'https://status.example.com/', external: true }), /href="https:\/\/status\.example\.com\/"/);
    assert.match(navItem({ href: 'https://docs.example.com/', label: 'Docs', external: true }), /href="https:\/\/docs\.example\.com\/"/);
    assert.throws(() => navItem({ href: 'javascript:alert(1)', label: 'L', external: true }), /Unsupported link/);
    Object.prototype.external = true; // eslint-disable-line no-extend-native
    try {
      assert.throws(() => stat({ label: 'L', href: 'https://evil.test/' }), /same-origin/);
      assert.throws(() => navItem({ href: '//evil.test', label: 'L' }), /same-origin/);
    } finally {
      delete Object.prototype.external;
    }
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
    assert.equal(themeSwitch({ id: 'theme-demo' }), example('theme-switch', 'default'));
    assert.equal(themeSwitch({ id: 'theme-demo-regular', compact: false }), example('theme-switch', 'regular'));
    const html = themeSwitch({ id: 'mode', value: 'dark', legend: 'Mode <x>' });
    assert.match(html, /^<fieldset class="ob-segmented ob-segmented--compact ob-theme-switch" id="mode">\n  <legend>Mode &lt;x&gt;<\/legend>/);
    assert.match(html, /name="mode" value="dark" checked>/);
    assert.equal((html.match(/ checked/g) ?? []).length, 1);
    assert.throws(() => themeSwitch({ id: 'mode', value: 'sepia' }), TypeError);
    assert.throws(() => themeSwitch({ id: 'a b' }), /needs an id/);
    assert.throws(() => themeSwitch({ id: '"x' }), /needs an id/);
    valid(html);
  });

  it('give every theme switch its own radio group: the id is required and is the group name', () => {
    assert.throws(() => themeSwitch(), /needs an id/);
    assert.throws(() => themeSwitch({}), /needs an id/);
    assert.throws(() => themeSwitch({ name: 'ob-theme' }), /needs an id/); // the old name option alone is not enough
    const two = themeSwitch({ id: 'top' }) + themeSwitch({ id: 'side' });
    assert.deepEqual([...new Set([...two.matchAll(/name="([\w-]+)"/g)].map(m => m[1]))], ['top', 'side']);
    valid(two);
  });

  it('accept only safe link targets', () => {
    for (const ok of ['/health', 'health/studio', '#top', '?status=fail', 'https://example.com/a?b=c#d', 'http://localhost:3000/', 'HTTPS://example.com', 'mailto:team@example.com', '//cdn.example.com/x', './a:b', '../up', '/a%20b']) assert.equal(safeHref(ok), ok, ok);
    for (const ok of ['/health', 'health/studio', '#top', '?status=fail', '/a/b?c=d#e', '/%2F%2Fevil.test', '/a.b/c', '/.well-known/x', '/a/...', '?next=//x', '#/../x', '/a?b=/./c']) assert.equal(safeHref(ok, { external: false }), ok, ok);
    for (const bad of ['/.//evil.test', '/a//b', '///evil.test', '/./a', '/a/./b', '/a/../b', '/a/..', '../up', './a', '.', '..', '/%2e/a', '/%2E%2E/a', '/.%2e/a', '/a/%2e', 'a//b?c']) {
      assert.throws(() => safeHref(bad, { external: false }), TypeError, bad);
    }
    for (const ok of ['./a:b', '../up', '/a//b']) assert.equal(safeHref(ok), ok); // the default mode does not apply the path rule
    const refusedEverywhere = ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:x', 'javascript\u0000:x', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x.test/1',
      '\\\\evil\\share', '/\\evil.com', '\\/evil.com', 'https://a b', '', 'x'.repeat(2049), null, 5, { toString: () => '/ok' }, ['/ok'],
      // Never safe to drop into an attribute by itself.
      '/a?b=1&c=2', '/x"onclick=1', "/x'y", '/<b>', '/a>b', '/`x`', '&#106;avascript:x', 'javascript&colon;x',
      // http and https need "//" after the colon.
      'https:evil.test', 'http:/evil.test', 'HTTPS:evil.test', 'https:\\\\evil.test',
      // Invisible or stripped characters.
      '\u00a0javascript:1', '\ufeffjavascript:1', 'javascript\u2028:1', 'https://a\u2028b', '/a\u202eb', '/a\u200bb', '/a\u00a0b', '/a\u00adb', ':x', 'foo:bar'];
    for (const bad of refusedEverywhere) {
      assert.throws(() => safeHref(bad), TypeError, `default: ${String(bad).slice(0, 40)}`);
      assert.throws(() => safeHref(bad, { external: false }), TypeError, `external false: ${String(bad).slice(0, 40)}`);
    }
    for (const bad of ['//evil.test', '//evil.test/a', 'https://example.com', 'http://x', 'mailto:a@b.test', 'HTTP://x', 'tel:123']) {
      assert.throws(() => safeHref(bad, { external: false }), /same-origin/, bad);
    }
    // Only a real true opts in to external links; a polluted prototype cannot.
    assert.throws(() => safeHref('//evil.test', { external: 'true' }), /same-origin/);
    assert.equal(safeHref('//cdn.example.com/x', { external: true }), '//cdn.example.com/x');
  });

  it('refuse sparse lists, so a hole is never read through Array.prototype', () => {
    Array.prototype[0] = { title: '<script>', href: 'javascript:1', label: 'from the prototype' }; // eslint-disable-line no-extend-native
    try {
      for (const render of [() => statGrid([, { label: 'B' }]), () => checkList([, { title: 'B' }]), () => nav({ label: 'N', items: [,] }), // eslint-disable-line no-sparse-arrays
        () => navItem({ href: '/', label: 'P', children: new Array(1) }), () => checkGroup({ id: 'g', title: 'G', checks: [,] })]) { // eslint-disable-line no-sparse-arrays
        assert.throws(render, /empty slot at 0/);
      }
      assert.throws(() => selectField({ id: 's', label: 'S', options: new Array(2) }), /empty slot at 0/);
    } finally {
      delete Array.prototype[0];
    }
    const holeLater = [{ label: 'A' }];
    holeLater.length = 2;
    assert.throws(() => statGrid(holeLater), /empty slot at 1/);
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
  const ATTRIBUTES = new Set(['class', 'type', 'role', 'id', 'name', 'value', 'href', 'disabled', 'checked', 'open', 'data-ob-copy-target', 'data-ob-copy-text', 'data-ob-copy-source', 'data-ob-copy-multiline',
    'aria-describedby', 'aria-hidden', 'aria-pressed', 'aria-current', 'aria-label', 'aria-labelledby']);
  const TAGS = new Set(['div', 'span', 'button', 'svg', 'use', 'pre', 'code', 'a', 'ul', 'li', 'details', 'summary', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'section', 'nav', 'fieldset', 'legend', 'label', 'input']);
  const UNKNOWN = ['role', 'type', 'class', 'style', 'onclick', 'onerror', 'kind', 'variant', 'aria', 'srcdoc', 'formaction', '"><x y="', 'constructor', '__proto__', 'toString', 'valueOf'];
  const renderers = {
    command: [o => command(o.text ?? 'npm ci', { id: 'c', ...o }), ['text', 'id', 'label', 'wrap', 'multiline']],
    copyText: [o => copyButton({ id: 'c', text: 't', ...o }), ['id', 'text', 'iconOnly', 'name', 'context', 'size', 'tip']],
    copyTarget: [o => copyButton({ id: 'c', target: 'x', ...o }), ['id', 'target', 'iconOnly', 'name', 'context', 'size', 'tip']],
    copyIcon: [o => copyButton({ id: 'c', text: 't', iconOnly: true, name: 'Copy', ...o }), ['id', 'text', 'name', 'size']],
    stat: [o => stat({ label: 'L', ...o }), ['label', 'value', 'status', 'pressed', 'href', 'current', 'disabled', 'external']],
    statExternal: [o => stat({ label: 'L', href: 'https://x.test/', external: true, ...o }), ['href', 'external']],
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
    navItem: [o => navItem({ href: '/x', label: 'L', ...o }), ['href', 'label', 'icon', 'current', 'status', 'statusLabel', 'children', 'external']],
    navExternal: [o => navItem({ href: 'https://x.test/', label: 'L', external: true, ...o }), ['href', 'external']],
    navChild: [o => navItem({ href: '/x', label: 'L', children: [{ href: '/y', label: 'C', ...o }] }), ['href', 'label', 'icon', 'current', 'status', 'statusLabel']],
    nav: [o => nav({ label: 'N', items: [{ href: '/x', label: 'L' }], ...o }), ['label', 'heading', 'items']],
    themeSwitch: [o => themeSwitch({ id: 't', ...o }), ['id', 'name', 'legend', 'value', 'compact']],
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
