import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import { BUTTON, button, checkbox, escape, icon, ICONS, radio, selectField, statusBadge, switchControl, textArea, textField } from '../html.mjs';
import { loadRules, validateSource } from '../validate.mjs';

const rules = loadRules();
const valid = html => assert.deepEqual(validateSource(html, 'render.html', rules), []);

describe('server-side renderers', () => {
  it('escape every special character', () => {
    assert.equal(escape(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('render buttons that submit only when asked and escape form values', () => {
    assert.equal(button('Cancel'), '<button type="button" class="ob-button ob-button--secondary">Cancel</button>');
    assert.equal(button('Save & close', { submit: true, name: 'action', value: '"save"', disabled: true }),
      '<button type="submit" class="ob-button ob-button--primary" name="action" value="&quot;save&quot;" disabled>Save &amp; close</button>');
    assert.equal(button('Delete', { variant: 'danger', size: 'sm' }), '<button type="button" class="ob-button ob-button--danger ob-button--sm">Delete</button>');
    assert.throws(() => button('x', { variant: 'primary" onclick="x' }), TypeError);
    assert.throws(() => button('x', { size: 'xl' }), TypeError);
    valid(button('Delete', { variant: 'ghost', size: 'lg' }));
  });

  it('associate labels, hints and errors with the control and keep literal text', () => {
    const html = textField({ id: 'title', label: '<Title>', name: 'title', value: 'a"b', required: true, hint: 'Short & clear', error: 'Too <long>' });
    assert.match(html, /<label class="ob-field__label" for="title">&lt;Title&gt;<\/label>/);
    assert.match(html, /<input class="ob-input" id="title" name="title" required type="text" value="a&quot;b" aria-describedby="title-hint title-error" aria-invalid="true">/);
    assert.match(html, /<p class="ob-field__hint" id="title-hint">Short &amp; clear<\/p>/);
    assert.match(html, /<p class="ob-field__error" id="title-error"><svg class="ob-icon ob-icon--sm" aria-hidden="true"><use href="#ob-icon-fail"\/><\/svg>Too &lt;long&gt;<\/p>/);
    assert.doesNotMatch(textField({ id: 'q', label: 'Q' }), /aria-describedby|aria-invalid/);
    assert.match(textField({ id: 'e', label: 'Email', type: 'email', autocomplete: 'email' }), /type="email" autocomplete="email"/);
    assert.throws(() => textField({ id: 'x', label: 'X', type: 'hidden" onfocus="x' }), TypeError);
    assert.throws(() => textField({ label: 'No id' }), /needs an id/);
    valid(html);
  });

  it('keep textarea values exact, including a leading newline and a closing tag', () => {
    assert.match(textArea({ id: 'notes', label: 'Notes', value: '\n</textarea>&' }),
      /<textarea class="ob-textarea" id="notes" rows="3">\n\n&lt;\/textarea&gt;&amp;<\/textarea>/);
    assert.match(textArea({ id: 'n2', label: 'N', placeholder: 'Say "hi"', rows: 5 }), /rows="5" placeholder="Say &quot;hi&quot;">\n<\/textarea>/);
  });

  it('wrap dropdowns so the arrow has room, and preserve option values and states', () => {
    const html = selectField({
      id: 'filter', name: 'filter', label: 'Filter', value: 'all', disabled: true,
      options: [{ value: 'all', label: 'All' }, { value: '<none>', label: 'None', disabled: true }],
    });
    assert.match(html, /<span class="ob-select"><select id="filter" name="filter" disabled>/);
    assert.match(html, /<option value="all" selected>All<\/option><option value="&lt;none&gt;" disabled>None<\/option>/);
    assert.throws(() => selectField({ id: 'x', label: 'X' }), /options list/);
    valid(html);
  });

  it('keep choices native, labelled and escaped', () => {
    assert.equal(checkbox({ label: 'Compare <all>', name: 'compare', checked: true }),
      '<label class="ob-checkbox"><input type="checkbox" name="compare" checked> Compare &lt;all&gt;</label>');
    assert.equal(radio({ name: 'theme', value: 'light', label: 'Light', invalid: true }),
      '<label class="ob-radio"><input type="radio" name="theme" value="light" aria-invalid="true"> Light</label>');
    assert.equal(switchControl({ label: 'Sync', disabled: true }),
      '<label class="ob-switch"><input type="checkbox" role="switch" disabled> Sync</label>');
    assert.throws(() => checkbox({ name: 'x' }), /visible label/);
  });

  it('render statuses with an icon and a word, never colour alone', () => {
    assert.equal(statusBadge('In review', 'warning'),
      '<span class="ob-badge ob-badge--warning"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-warn"/></svg>In review</span>');
    assert.match(statusBadge('Draft'), /^<span class="ob-badge"><svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-info"\/>/);
    assert.match(statusBadge('<b>', 'success'), /&lt;b&gt;<\/span>$/);
    assert.throws(() => statusBadge('x', 'pending'), TypeError);
    valid(statusBadge('Passing', 'success'));
  });

  it('only reference icons that exist in the sprite and the manifest', () => {
    const sprite = readFileSync(join(PACKAGE_DIR, 'src/icons.svg'), 'utf8');
    const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'components.manifest.json'), 'utf8'));
    assert.deepEqual([...sprite.matchAll(/id="ob-icon-([\w-]+)"/g)].map(m => m[1]), [...ICONS]);
    assert.deepEqual(manifest.icons, [...ICONS]);
    assert.equal(icon('check', { size: 'lg' }), '<svg class="ob-icon ob-icon--lg" aria-hidden="true"><use href="#ob-icon-check"/></svg>');
    assert.throws(() => icon('rocket'), TypeError);
    assert.throws(() => icon('check', { size: 'xl' }), TypeError);
  });

  it('match the button variants and sizes in the manifest', () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'components.manifest.json'), 'utf8'));
    const { variants } = manifest.components.find(c => c.name === 'button');
    assert.deepEqual(BUTTON.variants.map(v => `ob-button--${v}`), variants.kind);
    assert.deepEqual(BUTTON.sizes.filter(s => s !== 'md').map(s => `ob-button--${s}`), variants.size);
    for (const variant of BUTTON.variants) for (const size of BUTTON.sizes) valid(button('x', { variant, size }));
  });
});

// Hostile values for every option key, unknown keys and a polluted prototype.
describe('renderers under attack', () => {
  const HOSTILE = [
    '"><img src=x onerror=alert(1)>',
    "' onmouseover='alert(1)",
    '</label><script>alert(1)</script>',
    { toString: () => '" autofocus onfocus="alert(1)' },
    ['"', '<b>'],
  ];
  const ATTRIBUTES = new Set(['class', 'type', 'role', 'id', 'name', 'value', 'placeholder', 'autocomplete', 'rows', 'for',
    'aria-describedby', 'aria-invalid', 'aria-hidden', 'href', 'required', 'disabled', 'checked', 'selected']);
  const TAGS = new Set(['button', 'div', 'label', 'input', 'textarea', 'select', 'option', 'span', 'p', 'svg', 'use']);
  const UNKNOWN = ['role', 'type', 'class', 'style', 'onclick', 'kind', 'variant', 'aria', '"><x y="', 'constructor', '__proto__', 'toString'];
  const renderers = {
    button: [o => button('Go', o), ['variant', 'size', 'submit', 'disabled', 'name', 'value']],
    textField: [o => textField({ id: 'f', label: 'F', ...o }), ['id', 'label', 'hint', 'error', 'name', 'required', 'disabled', 'type', 'value', 'placeholder', 'autocomplete']],
    textArea: [o => textArea({ id: 'f', label: 'F', ...o }), ['id', 'label', 'hint', 'error', 'name', 'required', 'disabled', 'value', 'placeholder', 'rows']],
    selectField: [o => selectField({ id: 'f', label: 'F', options: [{ value: 'a', label: 'A' }], ...o }), ['id', 'label', 'hint', 'error', 'name', 'required', 'disabled', 'value']],
    selectOption: [o => selectField({ id: 'f', label: 'F', options: [{ value: 'a', label: 'A', ...o }] }), ['value', 'label', 'disabled']],
    checkbox: [o => checkbox({ label: 'C', ...o }), ['label', 'value', 'checked', 'invalid', 'id', 'name', 'required', 'disabled']],
    radio: [o => radio({ label: 'R', ...o }), ['label', 'value', 'checked', 'invalid', 'id', 'name', 'required', 'disabled']],
    switchControl: [o => switchControl({ label: 'S', ...o }), ['label', 'value', 'checked', 'invalid', 'id', 'name', 'required', 'disabled']],
    icon: [o => icon('check', o), ['size']],
    statusBadge: [o => statusBadge(o.label ?? 'x', o.status ?? 'info'), ['label', 'status']],
  };

  // The whole output must be tags with known attributes and quoted values, and text without quotes.
  function assertSafe(html, context) {
    const token = /<\/?[a-z]+(?:\s[a-z-]+(?:="[^"<>]*")?)*\s*\/?>|[^<>"']+/gy;
    let at = 0;
    for (let match = token.exec(html); match; match = token.exec(html)) {
      at = token.lastIndex;
      if (match[0].startsWith('<')) {
        assert.ok(TAGS.has(/^<\/?([a-z]+)/.exec(match[0])[1]), `${context}: tag in ${html}`);
        for (const attr of match[0].replace(/="[^"]*"/g, '=""').matchAll(/\s([a-z-]+)(?==|\s|\/?>)/g)) assert.ok(ATTRIBUTES.has(attr[1]), `${context}: attribute ${attr[1]} in ${html}`);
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

  it('escape or refuse hostile values for every option key, including unknown keys', () => {
    for (const [name, [render, keys]] of Object.entries(renderers)) {
      for (const key of [...keys, ...UNKNOWN]) {
        for (const value of HOSTILE) attempt(render, { [key]: value }, `${name}.${key}`);
        attempt(render, JSON.parse(`{${JSON.stringify(key)}: ${JSON.stringify('"><img>')}}`), `${name}.${key} (JSON)`);
      }
    }
  });

  it('ignore a polluted Object.prototype', () => {
    for (const [name, [render, keys]] of Object.entries(renderers)) {
      for (const key of [...keys, ...UNKNOWN.filter(k => k !== '__proto__' && k !== 'constructor' && k !== 'toString')]) {
        for (const value of [...HOSTILE, true]) {
          Object.prototype[key] = value; // eslint-disable-line no-extend-native
          try {
            attempt(render, {}, `${name} with Object.prototype.${key}`);
            attempt(render, undefined, `${name} with Object.prototype.${key} and no options`);
          } finally {
            delete Object.prototype[key];
          }
        }
      }
    }
    assert.equal(switchControl({ label: 'S', role: 'button' }), '<label class="ob-switch"><input type="checkbox" role="switch"> S</label>');
    assert.equal(checkbox({ label: 'C', role: '"><img>' }), '<label class="ob-checkbox"><input type="checkbox"> C</label>');
  });

  it("never call the caller's map, join or iterator on select options", () => {
    class Sneaky extends Array {
      map() { throw new Error('map called'); }
      join() { throw new Error('join called'); }
      [Symbol.iterator]() { throw new Error('iterator called'); }
    }
    const sneaky = Sneaky.from([{ value: 'a', label: 'A' }]);
    assert.match(selectField({ id: 's', label: 'S', options: sneaky }), /<option value="a">A<\/option>/);
    const proxy = new Proxy([{ value: 'b', label: '<B>' }], {
      get(target, key) {
        if (key === 'map' || key === 'join' || key === Symbol.iterator) throw new Error(`${String(key)} read`);
        return Reflect.get(target, key);
      },
    });
    assert.match(selectField({ id: 's', label: 'S', options: proxy }), /<option value="b">&lt;B&gt;<\/option>/);
    const huge = new Proxy([], { get: (t, k) => (k === 'length' ? 1e9 : Reflect.get(t, k)) });
    assert.throws(() => selectField({ id: 's', label: 'S', options: huge }), /at most/);
  });

  it('mark the selected option by its submitted string value', () => {
    const years = [{ value: 2026, label: '2026' }, { value: 2027, label: '2027' }];
    assert.match(selectField({ id: 'y', label: 'Year', value: '2027', options: years }), /<option value="2026">2026<\/option><option value="2027" selected>/);
    assert.match(selectField({ id: 'y', label: 'Year', value: 2026, options: [{ value: '2026', label: 'x' }] }), /value="2026" selected/);
    assert.doesNotMatch(selectField({ id: 'y', label: 'Year', options: [{ value: '', label: 'None' }] }), /selected/);
    assert.doesNotMatch(selectField({ id: 'y', label: 'Year', value: null, options: [{ label: 'No value' }] }), /selected/);
  });
});
