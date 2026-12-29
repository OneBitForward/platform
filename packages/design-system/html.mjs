// Server-side HTML renderers for the design system's form controls and status
// badge. Every label and value is escaped. Variants, types and states are
// checked against fixed lists, so caller input never reaches a class name or an
// attribute name.

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = value => String(value).replace(/[&<>"']/g, character => entities[character]);

const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'danger'];
const BUTTON_SIZES = ['sm', 'md', 'lg'];
const TEXT_TYPES = ['text', 'email', 'search', 'url', 'tel', 'password', 'number', 'date', 'time'];
const STATUS_ICONS = { success: 'pass', warning: 'warn', danger: 'fail', info: 'info', neutral: 'info' };
export const ICONS = Object.freeze(['mark', 'pass', 'warn', 'fail', 'info', 'chevron', 'check', 'close', 'copy', 'search', 'plus', 'external', 'menu', 'sun', 'moon', 'monitor']);

function oneOf(value, allowed, what) {
  if (!allowed.includes(value)) throw new TypeError(`Unknown ${what}: ${String(value)}. Use one of ${allowed.join(', ')}.`);
  return value;
}

function attribute(name, value) {
  return value == null || value === false ? '' : ` ${name}="${escape(value)}"`;
}

const flag = (name, on) => (on ? ` ${name}` : '');

function requireId(id, what) {
  if (typeof id !== 'string' || id === '') throw new TypeError(`${what} needs an id so its label can point at it`);
  return id;
}

/** A decorative inline SVG icon that uses the icons.svg sprite. */
export function icon(name, { size } = {}) {
  oneOf(name, ICONS, 'icon');
  const sizeClass = size ? ` ob-icon--${oneOf(size, ['sm', 'lg'], 'icon size')}` : '';
  return `<svg class="ob-icon${sizeClass}" aria-hidden="true"><use href="#ob-icon-${name}"/></svg>`;
}

export function button(label, { variant, size = 'md', submit = false, disabled = false, name, value } = {}) {
  const kind = oneOf(variant ?? (submit ? 'primary' : 'secondary'), BUTTON_VARIANTS, 'button variant');
  const sizeClass = oneOf(size, BUTTON_SIZES, 'button size') === 'md' ? '' : ` ob-button--${size}`;
  return `<button type="${submit ? 'submit' : 'button'}" class="ob-button ob-button--${kind}${sizeClass}"${attribute('name', name)}${attribute('value', value)}${flag('disabled', disabled)}>${escape(label)}</button>`;
}

// Label, control, hint and error, wired with aria-describedby and aria-invalid.
function field({ id, label, hint, error }, renderControl) {
  requireId(id, 'A form field');
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || null;
  const control = renderControl(attribute('aria-describedby', describedBy) + flag('aria-invalid="true"', Boolean(error)));
  return `<div class="ob-field">
  <label class="ob-field__label" for="${escape(id)}">${escape(label)}</label>
  ${control}${hint ? `
  <p class="ob-field__hint" id="${escape(hintId)}">${escape(hint)}</p>` : ''}${error ? `
  <p class="ob-field__error" id="${escape(errorId)}">${icon('fail', { size: 'sm' })}${escape(error)}</p>` : ''}
</div>`;
}

const common = ({ id, name, required, disabled }) => attribute('id', id) + attribute('name', name) + flag('required', required) + flag('disabled', disabled);

export function textField({ type = 'text', value, placeholder, autocomplete, ...options }) {
  oneOf(type, TEXT_TYPES, 'text field type');
  return field(options, aria => `<input class="ob-input"${common(options)} type="${type}"${attribute('value', value)}${attribute('placeholder', placeholder)}${attribute('autocomplete', autocomplete)}${aria}>`);
}

export function textArea({ value = '', placeholder, rows = 3, ...options }) {
  // HTML drops one newline straight after the opening tag, so add one to keep the value exact.
  return field(options, aria => `<textarea class="ob-textarea"${common(options)}${attribute('rows', rows)}${attribute('placeholder', placeholder)}${aria}>
${escape(value)}</textarea>`);
}

export function selectField({ options: choices, value, ...options }) {
  if (!Array.isArray(choices)) throw new TypeError('selectField needs an options list');
  const items = choices.map(choice => `<option value="${escape(choice.value)}"${flag('selected', choice.value === value)}${flag('disabled', choice.disabled)}>${escape(choice.label)}</option>`);
  return field(options, aria => `<span class="ob-select"><select${common(options)}${aria}>${items.join('')}</select></span>`);
}

function choice(kind, type, { label, value, checked, invalid, role, ...options }) {
  if (label == null || label === '') throw new TypeError(`A ${kind} needs a visible label`);
  return `<label class="ob-${kind}"><input type="${type}"${role ? ` role="${role}"` : ''}${common(options)}${attribute('value', value)}${flag('checked', checked)}${flag('aria-invalid="true"', invalid)}> ${escape(label)}</label>`;
}

export const checkbox = options => choice('checkbox', 'checkbox', options);
export const radio = options => choice('radio', 'radio', options);
export const switchControl = options => choice('switch', 'checkbox', { ...options, role: 'switch' });

/** A status badge: an icon and a word, never colour alone. */
export function statusBadge(label, status = 'neutral') {
  const icons = STATUS_ICONS[oneOf(status, Object.keys(STATUS_ICONS), 'status')];
  const variant = status === 'neutral' ? '' : ` ob-badge--${status}`;
  return `<span class="ob-badge${variant}">${icon(icons)}${escape(label)}</span>`;
}
