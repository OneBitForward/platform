// Server-side HTML renderers for the design system's form controls, status
// badge, copy button, command block, stat tiles, check rows, navigation and theme switch. Every label and value is escaped and every attribute is written by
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
export const ICONS = Object.freeze(['mark', 'pass', 'warn', 'fail', 'info', 'chevron', 'check', 'close', 'copy', 'search', 'plus', 'external', 'menu', 'sun', 'moon', 'monitor', 'chevron-left', 'chevron-right', 'user', 'help']);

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
    if (!Object.hasOwn(choices, i)) throw new TypeError(`selectField options have an empty slot at ${i}`);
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

// ---------- 0.2.0: command block, stat tiles, check rows, navigation, theme switch ----------

const MAX_ITEMS = 1000;

/**
 * Names an id must never take: an element id becomes a property of window (and,
 * on some elements, of document), so these would shadow what dist/copy.js and
 * dist/theme-switch.js read (DOM clobbering).
 */
const RESERVED_IDS = Object.freeze(['obCopy', 'createRange', 'getElementById', 'getSelection', 'addEventListener', 'querySelectorAll', 'readyState', 'documentElement', 'isSecureContext', 'clipboard', 'localStorage']);
const RESERVED = new Set(RESERVED_IDS.map(name => name.toLowerCase()));

/** An id that is safe in an IDREF list (aria-describedby): a letter, then letters, digits, - or _. */
function safeId(id, what) {
  if (typeof id !== 'string' || !/^[A-Za-z][\w-]{0,127}$/.test(id)) throw new TypeError(`${what} needs an id: a letter, then letters, digits, - or _`);
  if (RESERVED.has(id.toLowerCase())) throw new TypeError(`${what} cannot use the id "${id}": the design system scripts read that name`);
  return id;
}

/**
 * A link target, returned unchanged, that is safe in an attribute by itself
 * (it holds none of & " ' < > or a backtick) and whose meaning browsers do not
 * rewrite and readers cannot misread (no spaces, no control, bidi or zero-width
 * characters, no backslashes). At most 2048
 * characters. Throws a TypeError for anything else.
 *
 * With { external: false } only same-origin forms pass:
 *   a path ("/health", "health/studio"), a query ("?status=fail") or a
 *   fragment ("#checks"). Refused: "//host" (protocol-relative), any scheme
 *   ("https:", "javascript:", "foo:bar"), and a path with "//" anywhere or a
 *   "." or ".." segment (also as %2e), such as "/.//host" or "../a". A browser
 *   keeps those same-origin, but a server that echoes one into a Location
 *   header may not; never echo an href into a redirect.
 * With { external: true } (the default) these also pass:
 *   "http://..." and "https://..." (the scheme must be followed by "//", so
 *   "https:evil.test" is refused) and "mailto:...", plus "//host".
 *   Every other scheme (javascript:, data:, vbscript:, blob: ...) is refused.
 * Query strings cannot use "&": pass one parameter, or build the link elsewhere.
 */
export function safeHref(value, options) {
  const { external = true } = own(options);
  if (typeof value !== 'string' || value === '' || value.length > 2048) throw new TypeError('A link needs an href');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u00a0\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\\&"'<>`]/.test(value)) throw new TypeError('An href must not contain spaces, control or invisible characters, backslashes or & " \' < > `');
  const scheme = /^([^/?#:]*):/.exec(value);
  if (external !== true) {
    if (scheme || value.startsWith('//')) throw new TypeError('A same-origin link must be a path, a ?query or a #fragment; pass external: true for other sites');
    const end = value.search(/[?#]/);
    const path = end === -1 ? value : value.slice(0, end);
    if (path.includes('//') || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw new TypeError('A same-origin link must not contain "//" or a "." or ".." segment in its path');
    return value;
  }
  if (!scheme) return value;
  const name = scheme[1].toLowerCase();
  if ((name === 'http' || name === 'https') && value.startsWith('//', scheme[0].length)) return value;
  if (name === 'mailto') return value;
  throw new TypeError(`Unsupported link: ${scheme[1]}: (use http://, https:// or mailto:)`);
}

/**
 * Read list items by index into a fresh array, so the caller's methods are never
 * called. Own indexes only: a sparse array is refused, so a hole can never be
 * filled from Array.prototype.
 */
function items(list, what) {
  if (!Array.isArray(list)) throw new TypeError(`${what} needs a list`);
  const { length } = list;
  if (!Number.isSafeInteger(length) || length > MAX_ITEMS) throw new TypeError(`${what} takes at most ${MAX_ITEMS} items`);
  return Array.from({ length }, (_, i) => {
    if (!Object.hasOwn(list, i)) throw new TypeError(`${what} has an empty slot at ${i}`);
    return list[i];
  });
}

const join = list => Array.prototype.join.call(list, '');
const badgeHtml = (variant, iconName, label) => `<span${attribute('class', variant === 'neutral' ? 'ob-badge' : `ob-badge ob-badge--${variant}`)}>${icon(iconName)}${escape(label)}</span>`;

export const COPY_SIZES = Object.freeze(['sm', 'md', 'lg']);
export const COPY_TIPS = Object.freeze(['center', 'start', 'end']);

// Characters that must never be copied: control characters other than tab and
// line feed (Cc), format characters such as bidi controls and zero-width joiners
// (Cf), line and paragraph separators (Zl, Zp), every default-ignorable code
// point (variation selectors included, so an emoji with U+FE0F is refused) and
// the blank braille pattern U+2800. dist/copy.js uses the identical pattern.
const UNSAFE_COPY = /[^\P{Cc}\t\n]|[\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

// True when the last line is empty or only whitespace after a line feed (a pasted
// trailing newline runs a command in a terminal). trimEnd keeps this linear.
const endsWithBlankLine = value => value.slice(value.trimEnd().length).includes('\n');

/** Throw when text holds a character the copy button refuses; with lines: false, any line feed. */
function copyableText(text, what, { lines = true } = {}) {
  const value = String(text);
  if (UNSAFE_COPY.test(value) || endsWithBlankLine(value)) throw new TypeError(`${what} holds a hidden or control character, or ends with a blank line; it would not copy what the user sees`);
  if (!lines && value.includes('\n')) throw new TypeError(`${what} has more than one line: many terminals run each line on paste. Pass multiline: true if that is intended`);
  return value;
}

/**
 * A copy-to-clipboard button. dist/copy.js does the copying. It copies the text
 * of the element whose id is target (that element must carry the
 * data-ob-copy-source attribute and hold text only), or the literal text.
 * Text with hidden or control characters, or a blank last line, is refused;
 * interior line feeds are allowed here (see command() for commands).
 * iconOnly needs name (the accessible name); a labelled button may add context,
 * read only by screen readers. tip aligns the tooltip: center (default), start
 * or end (use end for a button at the inline end of a row or cell). The button
 * keeps its size: on success the icon becomes a check and a tooltip appears;
 * the status region announces the result.
 */
export function copyButton(input) {
  const { id, target, text, iconOnly = false, name, context, size = 'md', tip: tipAlign = 'center' } = own(input);
  safeId(id, 'A copy button');
  const hasTarget = target != null;
  if (hasTarget === (text != null)) throw new TypeError('A copy button needs exactly one of target (an element id) or text');
  if (hasTarget) safeId(target, 'A copy button target');
  else if (typeof text !== 'string' && typeof text !== 'number') throw new TypeError('A copy button text must be a string');
  else copyableText(text, 'A copy button text');
  oneOf(size, COPY_SIZES, 'copy button size');
  oneOf(tipAlign, COPY_TIPS, 'copy tooltip alignment');
  const icon_ = iconOnly === true;
  if (icon_ && (typeof name !== 'string' || name.trim() === '')) throw new TypeError('An icon-only copy button needs a name, for example "Copy order ID"');
  const classes = ['ob-copy__button', ...(icon_ ? ['ob-copy__button--icon'] : []), ...(size === 'md' ? [] : [`ob-copy__button--${size}`])].join(' ');
  const tip = `${id}-tip`;
  const source = hasTarget ? attribute('data-ob-copy-target', target) : attribute('data-ob-copy-text', String(text));
  const label = icon_ ? '' : `<span class="ob-copy__label">Copy</span>${context == null || context === '' ? '' : `<span class="ob-visually-hidden"> ${escape(context)}</span>`}`;
  return `<span${attribute('class', tipAlign === 'center' ? 'ob-copy' : `ob-copy ob-copy--tip-${tipAlign}`)}><button type="button"${attribute('class', classes)}${attribute('id', id)}${source}${attribute('aria-label', icon_ ? name : null)}${attribute('aria-describedby', tip)}><span class="ob-copy__glyph">${icon('copy')}${icon('check')}</span>${label}</button><span class="ob-tooltip__bubble ob-copy__tip" role="tooltip"${attribute('id', tip)}></span><span class="ob-copy__status ob-visually-hidden" role="status"></span></span>`;
}

/**
 * A command with a header label and a copy button (ob-copy) that copies
 * exactly the command text. Needs dist/copy.js. One line only, unless
 * multiline: true: many terminals run a pasted multi-line command line by line,
 * so a second line must be a deliberate choice. The code element then carries
 * data-ob-copy-multiline, which dist/copy.js requires before copying a line feed
 * from a command block.
 */
export function command(text, options) {
  const { id, label = 'Command', wrap = false, multiline = false } = own(options);
  safeId(id, 'A command block');
  if (typeof text !== 'string' && typeof text !== 'number') throw new TypeError('A command block needs the command text');
  copyableText(text, 'A command', { lines: multiline === true });
  return `<div${attribute('class', wrap === true ? 'ob-command ob-command--wrap' : 'ob-command')}>
  <div class="ob-command__header">
    <span class="ob-command__label">${escape(label)}</span>
    ${copyButton({ id: `${id}-copy`, target: `${id}-code`, size: 'sm', tip: 'end', context: `command: ${String(label)}` })}
  </div>
  <pre class="ob-command__pre"><code class="ob-command__code"${attribute('id', `${id}-code`)} data-ob-copy-source${flag('data-ob-copy-multiline', multiline)}>${escape(text)}</code></pre>
</div>`;
}

export const STAT_STATUSES = Object.freeze(['neutral', 'success', 'warning', 'danger', 'info', 'needs-you']);
const STAT_ICONS = { success: 'pass', warning: 'warn', danger: 'fail', info: 'info', 'needs-you': 'user' };

/**
 * A count tile. With pressed (true or false) it is a filter button with
 * aria-pressed; with href it is a link (current: true sets aria-current);
 * otherwise a plain tile. Links are same-origin only (see safeHref) unless
 * external: true. The needs-you status uses the same icon as check rows.
 */
export function stat(input) {
  const { label, value, status = 'neutral', pressed, href, current, disabled, external = false } = own(input);
  if (label == null || label === '') throw new TypeError('A stat tile needs a label');
  oneOf(status, STAT_STATUSES, 'stat status');
  const cls = attribute('class', status === 'neutral' ? 'ob-stat' : `ob-stat ob-stat--${status}`);
  const inner = `<span class="ob-stat__label">${status === 'neutral' ? '' : icon(STAT_ICONS[status])}${escape(label)}</span><span class="ob-stat__value">${escape(value ?? '')}</span>`;
  if (href != null) return `<a${cls}${attribute('href', safeHref(href, { external: external === true }))}${attribute('aria-current', current === true ? 'true' : null)}>${inner}</a>`;
  if (typeof pressed === 'boolean') return `<button type="button"${cls}${attribute('aria-pressed', String(pressed))}${flag('disabled', disabled)}>${inner}</button>`;
  return `<div${cls}>${inner}</div>`;
}

/** A row of stat tiles. */
export function statGrid(tiles) {
  return `<ul class="ob-stat-grid">${join(items(tiles, 'statGrid').map(t => `<li>${stat(t)}</li>`))}</ul>`;
}

const CHECK_STATUS = {
  pass: ['success', 'pass', 'Pass'],
  warn: ['warning', 'warn', 'Warning'],
  fail: ['danger', 'fail', 'Fail'],
  'needs-you': ['info', 'user', 'Needs you'],
  info: ['neutral', 'info', 'Info'],
};
export const CHECK_STATUSES = Object.freeze(Object.keys(CHECK_STATUS));
const HEADING_LEVELS = [2, 3, 4, 5, 6];

/** A status badge for a check: pass, warn, fail, needs-you or info, with an icon and a word. */
export function checkBadge(status = 'info', label) {
  const [variant, iconName, word] = CHECK_STATUS[oneOf(status, CHECK_STATUSES, 'check status')];
  return badgeHtml(variant, iconName, label ?? word);
}

/**
 * One expandable check: status badge, title, optional trailing badge and a
 * native <details> body with what, why and how to fix it (and an optional command).
 */
export function check(input) {
  const { status = 'info', title, label, trailing, what, why, fix, command: commandOptions, open = false, headingLevel = 4 } = own(input);
  if (title == null || title === '') throw new TypeError('A check needs a title');
  const level = oneOf(headingLevel, HEADING_LEVELS, 'heading level');
  const extra = trailing == null ? '' : (() => { const t = own(trailing); return `<span class="ob-check__meta">${checkBadge(t.status ?? 'info', t.label)}</span>`; })();
  const section = (heading, text, more = '') => `
    <div class="ob-check__section"><h${level} class="ob-check__heading">${heading}</h${level}>${text == null || text === '' ? '' : `<p>${escape(text)}</p>`}${more}</div>`;
  const parts = [];
  if (what != null && what !== '') parts.push(section('What this checks', what));
  if (why != null && why !== '') parts.push(section('Why it matters', why));
  const cmd = commandOptions == null ? '' : (() => { const c = own(commandOptions); return command(c.text, { id: c.id, label: c.label }); })();
  if ((fix != null && fix !== '') || cmd) parts.push(section('How to fix it', fix, cmd));
  if (!parts.length) parts.push(`
    <p class="ob-text-secondary">No further details.</p>`);
  return `<details class="ob-check"${flag('open', open)}>
  <summary class="ob-check__summary">${checkBadge(status, label)}<span class="ob-check__title">${escape(title)}</span>${extra}<svg class="ob-icon ob-icon--sm ob-check__chevron" aria-hidden="true"><use href="#ob-icon-chevron"/></svg></summary>
  <div class="ob-check__body">${join(parts)}
  </div>
</details>`;
}

/** A list of checks. */
export function checkList(checks) {
  return `<ul class="ob-check-list">
${join(items(checks, 'checkList').map(c => `<li>${check(c)}</li>\n`))}</ul>`;
}

/** A titled group of checks with a count. Checks inside use the next heading level. */
export function checkGroup(input) {
  const { id, title, checks, headingLevel = 3 } = own(input);
  safeId(id, 'A check group');
  if (title == null || title === '') throw new TypeError('A check group needs a title');
  const level = oneOf(headingLevel, HEADING_LEVELS.slice(0, -1), 'heading level');
  const list = items(checks, 'checkGroup');
  const inner = list.map(c => ({ ...own(c), headingLevel: level + 1 }));
  return `<section class="ob-check-group"${attribute('aria-labelledby', id)}>
<div class="ob-check-group__header"><h${level} class="ob-check-group__title"${attribute('id', id)}>${escape(title)}</h${level}><span class="ob-count">${list.length}<span class="ob-visually-hidden"> ${list.length === 1 ? 'check' : 'checks'}</span></span></div>
${checkList(inner)}
</section>`;
}

export const NAV_STATUSES = Object.freeze(['ok', 'warn', 'fail', 'unknown']);
const NAV_STATUS = { ok: ['pass', 'OK'], warn: ['warn', 'Warning'], fail: ['fail', 'Failing'], unknown: ['help', 'Status unknown'] };

/** The status indicator for a navigation item: an icon in the status colour with a required text alternative. */
export function navStatus(status, label) {
  const [iconName, word] = NAV_STATUS[oneOf(status, NAV_STATUSES, 'navigation status')];
  const text = label == null || label === '' ? word : label;
  return `<span${attribute('class', `ob-nav__status ob-nav__status--${status}`)} role="img"${attribute('aria-label', text)}>${icon(iconName)}</span>`;
}

function navLink(input, depth) {
  const { href, label, icon: iconName, current = false, status, statusLabel, children, external = false } = own(input);
  if (label == null || label === '') throw new TypeError('A navigation item needs a label');
  const link = `<a class="ob-nav__link"${attribute('href', safeHref(href, { external: external === true }))}${attribute('aria-current', current === true ? 'page' : null)}>${iconName == null ? '' : icon(iconName)}${escape(label)}${status == null ? '' : navStatus(status, statusLabel)}</a>`;
  if (children == null || depth > 0) return `<li>${link}</li>`;
  return `<li class="ob-nav__item">${link}<ul class="ob-nav__sub">${join(items(children, 'navItem children').map(c => navLink(c, 1)))}</ul></li>`;
}

/**
 * One sidebar navigation item, with optional status and one level of sub-items.
 * href is same-origin only (see safeHref); set external: true on an item to link to another site.
 */
export const navItem = input => navLink(input, 0);

/** A labelled sidebar navigation list. */
export function nav(input) {
  const { label, heading, items: list } = own(input);
  if (label == null || label === '') throw new TypeError('A navigation needs an accessible label');
  return `<nav${attribute('aria-label', label)}>${heading == null ? '' : `<p class="ob-nav__heading">${escape(heading)}</p>`}<ul class="ob-nav">${join(items(list, 'nav').map(navItem))}</ul></nav>`;
}

/**
 * The light, dark or system switch. dist/theme-switch.js wires it and keeps
 * every switch on the page in step. id is required and must be unique on the
 * page: it is the fieldset's id and the radio group's name, so two switches
 * never share one radio group.
 */
export function themeSwitch(input) {
  const { id, legend = 'Colour mode', value = 'system', compact = true } = own(input);
  safeId(id, 'A theme switch');
  const name = id;
  oneOf(value, ['light', 'dark', 'system'], 'theme value');
  const option = (v, iconName, text) => `
  <label class="ob-segmented__option"><input type="radio"${attribute('name', name)}${attribute('value', v)}${flag('checked', v === value)}><span>${icon(iconName, { size: 'sm' })}<span class="ob-theme-switch__text">${text}</span></span></label>`;
  return `<fieldset${attribute('class', compact === false ? 'ob-segmented ob-theme-switch' : 'ob-segmented ob-segmented--compact ob-theme-switch')}${attribute('id', id)}>
  <legend>${escape(legend)}</legend>${option('light', 'sun', 'Light')}${option('dark', 'moon', 'Dark')}${option('system', 'monitor', 'System')}
</fieldset>`;
}
