// Server-side HTML renderers for the design system's form controls and status
// badge. Every label and value is escaped and every attribute is written by
// attribute(). Variants, types and states are checked against fixed lists, so
// caller input never reaches a class name or an attribute name. Only the
// caller's own properties are read: unknown keys are ignored and a polluted
// Object.prototype cannot add options.

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = value => String(value).replace(/[&<>"']/g, character => entities[character]);

const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'danger'];
const BUTTON_SIZES = ['sm', 'md', 'lg'];
const MAX_OPTIONS = 10000;
const TEXT_TYPES = ['text', 'email', 'search', 'url', 'tel', 'password', 'number', 'date', 'time'];
const STATUS_ICONS = { success: 'pass', warning: 'warn', danger: 'fail', info: 'info', neutral: 'info' };
export const ICONS = Object.freeze(['mark', 'pass', 'warn', 'fail', 'info', 'chevron', 'check', 'close', 'copy', 'search', 'plus', 'external', 'menu', 'sun', 'moon', 'monitor']);

function oneOf(value, allowed, what) {
  if (!allowed.includes(value)) throw new TypeError(`Unknown ${what}: ${String(value)}. Use one of ${allowed.join(', ')}.`);
  return value;
}

// The single attribute writer. Names are always literals in this file.
function attribute(name, value) {
  return value == null || value === false ? '' : ` ${name}="${escape(value)}"`;
}

const flag = (name, on) => (on === true ? ` ${name}` : '');

/** Copy only the caller's own enumerable properties into an object with no prototype. */
function own(options) {
  const out = Object.create(null);
  if (options !== null && typeof options === 'object') {
    for (const key of Object.keys(options)) out[key] = options[key];
  }
  return out;
}

function requireId(id, what) {
  if (typeof id !== 'string' || id === '') throw new TypeError(`${what} needs an id so its label can point at it`);
  return id;
}

/** A decorative inline SVG icon that uses the icons.svg sprite. */
export function icon(name, options) {
  const { size } = own(options);
  oneOf(name, ICONS, 'icon');
  const sizeClass = size ? ` ob-icon--${oneOf(size, ['sm', 'lg'], 'icon size')}` : '';
  return `<svg${attribute('class', `ob-icon${sizeClass}`)} aria-hidden="true"><use${attribute('href', `#ob-icon-${name}`)}/></svg>`;
}

export const BUTTON = Object.freeze({ variants: Object.freeze([...BUTTON_VARIANTS]), sizes: Object.freeze([...BUTTON_SIZES]) });

export function button(label, options) {
  const { variant, size = 'md', submit = false, disabled = false, name, value } = own(options);
  const kind = oneOf(variant ?? (submit === true ? 'primary' : 'secondary'), BUTTON_VARIANTS, 'button variant');
  const sizeClass = oneOf(size, BUTTON_SIZES, 'button size') === 'md' ? '' : ` ob-button--${size}`;
  return `<button${attribute('type', submit === true ? 'submit' : 'button')}${attribute('class', `ob-button ob-button--${kind}${sizeClass}`)}${attribute('name', name)}${attribute('value', value)}${flag('disabled', disabled)}>${escape(label)}</button>`;
}

// Label, control, hint and error, wired with aria-describedby and aria-invalid.
function field(options, renderControl) {
  const { id, label, hint, error } = own(options);
  requireId(id, 'A form field');
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || null;
  const control = renderControl(attribute('aria-describedby', describedBy) + attribute('aria-invalid', error ? 'true' : null));
  return `<div class="ob-field">
  <label class="ob-field__label"${attribute('for', id)}>${escape(label)}</label>
  ${control}${hint ? `
  <p class="ob-field__hint"${attribute('id', hintId)}>${escape(hint)}</p>` : ''}${error ? `
  <p class="ob-field__error"${attribute('id', errorId)}>${icon('fail', { size: 'sm' })}${escape(error)}</p>` : ''}
</div>`;
}

function common(options) {
  const { id, name, required, disabled } = own(options);
  return attribute('id', id) + attribute('name', name) + flag('required', required) + flag('disabled', disabled);
}

export function textField(input) {
  const { type = 'text', value, placeholder, autocomplete, ...options } = own(input);
  oneOf(type, TEXT_TYPES, 'text field type');
  return field(options, aria => `<input class="ob-input"${common(options)}${attribute('type', type)}${attribute('value', value)}${attribute('placeholder', placeholder)}${attribute('autocomplete', autocomplete)}${aria}>`);
}

export function textArea(input) {
  const { value = '', placeholder, rows = 3, ...options } = own(input);
  // HTML drops one newline straight after the opening tag, so add one to keep the value exact.
  return field(options, aria => `<textarea class="ob-textarea"${common(options)}${attribute('rows', rows)}${attribute('placeholder', placeholder)}${aria}>
${escape(value)}</textarea>`);
}

export function selectField(input) {
  const { options: choices, value, ...options } = own(input);
  if (!Array.isArray(choices)) throw new TypeError('selectField needs an options list');
  // Read by index into a fresh array: the caller's map, join or iterator are never called.
  // Values are compared as the strings the browser submits, so 2027 matches "2027".
  const selected = value == null ? null : String(value);
  const { length } = choices;
  if (!Number.isSafeInteger(length) || length > MAX_OPTIONS) throw new TypeError(`selectField takes at most ${MAX_OPTIONS} options`);
  const items = Array.from({ length }, (_, i) => {
    const c = own(choices[i]);
    const optionValue = String(c.value ?? '');
    return `<option${attribute('value', optionValue)}${flag('selected', optionValue === selected)}${flag('disabled', c.disabled)}>${escape(c.label ?? '')}</option>`;
  });
  return field(options, aria => `<span class="ob-select"><select${common(options)}${aria}>${Array.prototype.join.call(items, '')}</select></span>`);
}

// kind, type and role come from this file only; the caller's options never set them.
function choice(kind, type, role, input) {
  const { label, value, checked, invalid, ...options } = own(input);
  if (label == null || label === '') throw new TypeError(`A ${kind} needs a visible label`);
  return `<label${attribute('class', `ob-${kind}`)}><input${attribute('type', type)}${attribute('role', role)}${common(options)}${attribute('value', value)}${flag('checked', checked)}${attribute('aria-invalid', invalid === true ? 'true' : null)}> ${escape(label)}</label>`;
}

export const checkbox = options => choice('checkbox', 'checkbox', null, options);
export const radio = options => choice('radio', 'radio', null, options);
export const switchControl = options => choice('switch', 'checkbox', 'switch', options);

/** A status badge: an icon and a word, never colour alone. */
export function statusBadge(label, status = 'neutral') {
  const icons = STATUS_ICONS[oneOf(status, Object.keys(STATUS_ICONS), 'status')];
  const variant = status === 'neutral' ? '' : ` ob-badge--${status}`;
  return `<span${attribute('class', `ob-badge${variant}`)}>${icon(icons)}${escape(label)}</span>`;
}
