import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import { button, checkbox, escape, icon, ICONS, radio, selectField, statusBadge, switchControl, textArea, textField } from '../html.mjs';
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
});
