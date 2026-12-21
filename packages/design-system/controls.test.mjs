import assert from 'node:assert/strict';
import test from 'node:test';
import { button, checkbox, radio, selectField, statusBadge, textArea, textField } from './controls.mjs';

test('buttons submit only when requested and escape form values', () => {
  assert.equal(button('Cancel'), '<button type="button">Cancel</button>');
  assert.equal(button('Save & close', { submit: true, name: 'action', value: '"save"', disabled: true }),
    '<button type="submit" name="action" value="&quot;save&quot;" disabled>Save &amp; close</button>');
});

test('fields associate labels and preserve literal text', () => {
  assert.equal(textField({ id: 'title', label: '<Title>', name: 'title', value: 'a"b', required: true }).trim(),
    '<label for="title">&lt;Title&gt;</label>\n    <input id="title" name="title" required type="text" value="a&quot;b">');
  assert.match(textArea({ id: 'notes', label: 'Notes', value: '\n</textarea>&' }),
    /<textarea id="notes" rows="3">\n\n&lt;\/textarea&gt;&amp;<\/textarea>/);
});

test('dropdowns reserve arrow space and preserve option values and states', () => {
  const html = selectField({
    id: 'filter', name: 'filter', label: 'Filter', value: 'all',
    options: [{ value: 'all', label: 'All' }, { value: '<none>', label: 'None', disabled: true }],
  });
  assert.match(html, /<label for="filter">Filter<\/label>/);
  assert.match(html, /class="select-field"><select id="filter" name="filter">/);
  assert.match(html, /<option value="all" selected>All<\/option><option value="&lt;none&gt;" disabled>None<\/option>/);
});

test('choices stay native and statuses include readable text', () => {
  assert.equal(checkbox({ label: 'Compare', controls: 'comparison', checked: true }),
    '<label><input type="checkbox" aria-controls="comparison" checked> Compare</label>');
  assert.equal(radio({ name: 'theme', value: 'light', label: 'Light' }),
    '<input type="radio" name="theme" value="light" aria-label="Light">');
  assert.equal(statusBadge('In review', 'pending'), '<span class="status" data-state="pending">In review</span>');
});
