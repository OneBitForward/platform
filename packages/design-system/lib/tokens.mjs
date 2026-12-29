// Loads the design tokens (W3C Design Tokens Community Group format, 2025.10),
// validates them and turns them into CSS custom properties.
//
// Scopes, decided by the token path:
//   theme.<light|dark>.*          colour mode values         -> :root and dark blocks
//   accent.<name>.<light|dark>.*  one product accent         -> [data-accent="name"] blocks
//   character.<name>.*            shape, density and type    -> [data-character="name"] blocks
//   narrow.*                      overrides below 600px      -> media query block
//   anything else                 mode-independent primitive -> :root
//
// An alias becomes a var() reference to the aliased custom property, so the CSS
// keeps the relationship and stays live. A character may alias theme.light.*;
// that alias always follows the active colour mode.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const PREFIX = 'ob';
export const MODES = ['light', 'dark'];
const VENDOR = 'com.onebitforward';
const TYPES = new Set(['color', 'dimension', 'fontFamily', 'fontWeight', 'fontFeatureSettings', 'duration', 'cubicBezier', 'number', 'shadow']);
// An OpenType feature tag as CSS font-feature-settings takes it: four lower-case letters or digits.
const FEATURE_TAG = /^[a-z0-9]{4}$/;
const ALIAS = /^\{([^{}]+)\}$/;
const ACCENT_NAMES = { fill: 'color-accent', 'fill-hover': 'color-accent-hover', 'on-fill': 'color-on-accent', text: 'color-accent-text', focus: 'color-focus' };
const UNQUOTED_FONTS = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', '-apple-system', 'BlinkMacSystemFont']);

export class TokenError extends Error {}
const fail = message => { throw new TokenError(message); };

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Read every *.tokens.json file in a directory, sorted by name for determinism. */
export function readTokenFiles(dir) {
  return readdirSync(dir).filter(name => name.endsWith('.tokens.json')).sort()
    .map(name => ({ name, data: JSON.parse(readFileSync(join(dir, name), 'utf8')) }));
}

function merge(target, source, file, path = []) {
  for (const [key, value] of Object.entries(source)) {
    if (key === '$description' && path.length === 0) continue; // file-level description
    if (!(key in target)) { target[key] = value; continue; }
    if (isPlainObject(target[key]) && isPlainObject(value) && !('$value' in value) && !('$value' in target[key])) {
      merge(target[key], value, file, [...path, key]);
    } else if (!key.startsWith('$') || JSON.stringify(target[key]) !== JSON.stringify(value)) {
      fail(`${file}: "${[...path, key].join('.')}" is defined in more than one file`);
    }
  }
  return target;
}

function scopeOf(path) {
  const [head, a, b] = path;
  if (head === 'theme') {
    if (!MODES.includes(a)) fail(`${path.join('.')}: theme groups must be "light" or "dark"`);
    return { kind: 'theme', mode: a, key: `theme.${a}`, rest: path.slice(2) };
  }
  if (head === 'accent') {
    if (!MODES.includes(b)) fail(`${path.join('.')}: accent tokens live under accent.<name>.light or accent.<name>.dark`);
    return { kind: 'accent', name: a, mode: b, key: `accent.${a}.${b}`, rest: path.slice(3) };
  }
  if (head === 'character') return { kind: 'character', name: a, key: `character.${a}`, rest: path.slice(2) };
  if (head === 'narrow') return { kind: 'narrow', key: 'narrow', rest: path.slice(1) };
  return { kind: 'static', key: 'static', rest: path };
}

function cssNameOf(scope, path) {
  if (scope.kind === 'accent') {
    const name = ACCENT_NAMES[scope.rest.join('.')];
    if (!name) fail(`${path.join('.')}: accent tokens must be one of ${Object.keys(ACCENT_NAMES).join(', ')}`);
    return `--${PREFIX}-${name}`;
  }
  return `--${PREFIX}-${scope.rest.join('-')}`;
}

function validateName(segment, path) {
  if (segment.startsWith('$') || /[{}.]/.test(segment) || segment === '') fail(`${path.join('.')}: invalid token or group name "${segment}"`);
  if (!/^[a-z0-9-]+$/.test(segment)) fail(`${path.join('.')}: names use lowercase letters, digits and hyphens`);
}

function flatten(group, path, inheritedType, extensions, out) {
  const type = group.$type ?? inheritedType;
  const ext = { ...extensions, ...group.$extensions?.[VENDOR] };
  for (const [key, node] of Object.entries(group)) {
    if (key.startsWith('$')) continue;
    validateName(key, [...path, key]);
    if (!isPlainObject(node)) fail(`${[...path, key].join('.')}: expected a token or a group`);
    if ('$value' in node) {
      const tokenType = node.$type ?? type;
      if (!TYPES.has(tokenType)) fail(`${[...path, key].join('.')}: unsupported or missing $type "${tokenType}"`);
      out.push({ path: [...path, key], type: tokenType, value: node.$value, description: node.$description ?? '', ext: { ...ext, ...node.$extensions?.[VENDOR] } });
    } else {
      flatten(node, [...path, key], type, ext, out);
    }
  }
}

const checkNumber = (value, where) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${where}: expected a number, got ${JSON.stringify(value)}`);
};

function validateValue(type, value, where) {
  if (typeof value === 'string' && ALIAS.test(value)) return;
  switch (type) {
    case 'color': {
      if (!isPlainObject(value) || value.colorSpace !== 'oklch') fail(`${where}: colours must be OKLCH objects ({ colorSpace: "oklch", components: [l, c, h] })`);
      const [l, c, h] = value.components ?? [];
      if (value.components?.length !== 3) fail(`${where}: OKLCH needs three components`);
      checkNumber(l, where); checkNumber(c, where);
      if (h !== 'none') checkNumber(h, where);
      if (l < 0 || l > 1) fail(`${where}: lightness must be between 0 and 1`);
      if (value.alpha !== undefined && (typeof value.alpha !== 'number' || value.alpha < 0 || value.alpha > 1)) fail(`${where}: alpha must be between 0 and 1`);
      return;
    }
    case 'dimension':
    case 'duration': {
      const units = type === 'dimension' ? ['px', 'rem'] : ['ms', 's'];
      if (!isPlainObject(value) || !units.includes(value.unit)) fail(`${where}: ${type} needs { value, unit } with unit ${units.join(' or ')}`);
      checkNumber(value.value, where);
      return;
    }
    case 'fontFamily':
      if (!(typeof value === 'string' || (Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string')))) fail(`${where}: fontFamily must be a string or a list of strings`);
      return;
    case 'fontFeatureSettings':
      // A list of feature tags to switch on; an empty list is "normal" (the font's defaults).
      if (!Array.isArray(value) || value.length > 20 || !value.every(v => typeof v === 'string' && FEATURE_TAG.test(v)) || new Set(value).size !== value.length) fail(`${where}: fontFeatureSettings must be a list of distinct four-character feature tags such as "ss01"`);
      return;
    case 'fontWeight':
      checkNumber(value, where);
      if (value < 1 || value > 1000) fail(`${where}: font weight must be 1 to 1000`);
      return;
    case 'cubicBezier':
      if (!Array.isArray(value) || value.length !== 4) fail(`${where}: cubicBezier needs four numbers`);
      value.forEach(v => checkNumber(v, where));
      return;
    case 'number':
      checkNumber(value, where);
      return;
    default: { // shadow
      const layers = Array.isArray(value) ? value : [value];
      for (const layer of layers) {
        if (!isPlainObject(layer)) fail(`${where}: shadow layers must be objects`);
        validateValue('color', layer.color, `${where} (shadow colour)`);
        for (const part of ['offsetX', 'offsetY', 'blur', 'spread']) validateValue('dimension', layer[part], `${where} (shadow ${part})`);
      }
    }
  }
}

/** Load, merge and validate the tokens. Returns a model used by every generator. */
export function loadTokens(files) {
  const tree = {};
  const defaults = {};
  for (const { name, data } of files) merge(tree, data, name);
  for (const group of ['accent', 'character']) {
    const value = tree[group]?.$extensions?.[VENDOR]?.default;
    if (value) defaults[group] = value;
  }
  const list = [];
  flatten(tree, [], undefined, {}, list);
  const byPath = new Map();
  for (const token of list) {
    token.id = token.path.join('.');
    token.scope = scopeOf(token.path);
    token.cssName = cssNameOf(token.scope, token.path);
    validateValue(token.type, token.value, token.id);
    byPath.set(token.id, token);
  }

  // Aliases: target exists, types match, no cycles, and the scope rule holds.
  for (const token of list) {
    const target = aliasTarget(token, byPath);
    if (!target) continue;
    if (target.type !== token.type) fail(`${token.id}: alias type ${token.type} does not match ${target.id} (${target.type})`);
    const s = token.scope; const t = target.scope;
    const allowed = t.kind === 'static' || t.key === s.key
      || (t.kind === 'theme' && (s.kind === 'character' ? t.mode === 'light' : s.mode === t.mode));
    if (!allowed) fail(`${token.id}: cannot alias ${target.id} from another scope`);
    const seen = new Set([token.id]);
    for (let next = target; next; next = aliasTarget(next, byPath)) {
      if (seen.has(next.id)) fail(`${token.id}: alias cycle through ${next.id}`);
      seen.add(next.id);
    }
  }

  // Parallel groups must define the same names.
  const keysOf = scopeKey => list.filter(t => t.scope.key === scopeKey).map(t => t.cssName).sort().join(',');
  const sameKeys = (scopes, label) => {
    const [first, ...others] = scopes;
    for (const other of others) if (keysOf(other) !== keysOf(first)) fail(`${label}: ${other} does not define the same tokens as ${first}`);
  };
  sameKeys(MODES.map(m => `theme.${m}`), 'theme');
  const accents = [...new Set(list.filter(t => t.scope.kind === 'accent').map(t => t.scope.name))];
  const characters = [...new Set(list.filter(t => t.scope.kind === 'character').map(t => t.scope.name))];
  sameKeys(accents.flatMap(a => MODES.map(m => `accent.${a}.${m}`)), 'accent');
  sameKeys(characters.map(c => `character.${c}`), 'character');
  for (const [group, names] of [['accent', accents], ['character', characters]]) {
    if (!names.includes(defaults[group])) fail(`${group}: the default "${defaults[group]}" is not defined`);
  }
  const seenCss = new Map();
  for (const token of list) {
    const key = `${token.scope.key}|${token.cssName}`;
    if (seenCss.has(key)) fail(`${token.id} and ${seenCss.get(key)} produce the same CSS name ${token.cssName}`);
    seenCss.set(key, token.id);
  }
  return { list, byPath, accents, characters, defaults };
}

function aliasTarget(token, byPath) {
  if (typeof token.value !== 'string') return null;
  const match = ALIAS.exec(token.value);
  if (!match) return null;
  const target = byPath.get(match[1]);
  if (!target) fail(`${token.id}: alias ${token.value} does not exist`);
  return target;
}

/**
 * Resolve a token to its literal value in a colour mode. Aliases into
 * theme.light follow the requested mode.
 */
export function resolveToken(model, id, mode = 'light') {
  let token = model.byPath.get(id);
  if (!token) fail(`Unknown token ${id}`);
  for (;;) {
    const target = aliasTarget(token, model.byPath);
    if (!target) return token.value;
    token = target.scope.kind === 'theme' && token.scope.kind !== 'theme'
      ? model.byPath.get(target.id.replace(/^theme\.light\./, `theme.${mode}.`))
      : target;
  }
}

const num = value => String(Number(value.toFixed(4)));

function formatColor(value) {
  const [l, c, h] = value.components;
  if (value.alpha === 0) return 'transparent';
  const alpha = value.alpha === undefined || value.alpha === 1 ? '' : ` / ${num(value.alpha)}`;
  return `oklch(${num(l)} ${num(c)} ${h === 'none' ? 'none' : num(h)}${alpha})`;
}

function formatShadow(value) {
  const layers = Array.isArray(value) ? value : [value];
  const isNone = layers.every(l => [l.offsetX, l.offsetY, l.blur, l.spread].every(d => d.value === 0));
  if (isNone) return 'none';
  return layers.map(l => `${l.inset ? 'inset ' : ''}${[l.offsetX, l.offsetY, l.blur, l.spread].map(d => `${num(d.value)}${d.value === 0 ? '' : d.unit}`).join(' ')} ${formatColor(l.color)}`).join(', ');
}

/** Format a literal (non-alias) token value as CSS. */
export function formatValue(type, value, ext = {}) {
  switch (type) {
    case 'color': return formatColor(value);
    case 'dimension':
    case 'duration': return `${num(value.value)}${value.unit}`;
    case 'fontFamily': return (Array.isArray(value) ? value : [value]).map(f => (UNQUOTED_FONTS.has(f) ? f : `"${f.replace(/["\\]/g, '')}"`)).join(', ');
    case 'cubicBezier': return `cubic-bezier(${value.map(num).join(', ')})`;
    case 'fontFeatureSettings': return value.length ? value.map(tag => `"${tag}"`).join(', ') : 'normal';
    case 'shadow': return formatShadow(value);
    default: return `${num(value)}${ext.unit ?? ''}`; // number, fontWeight
  }
}

/** Custom properties derived from the accent with color-mix, declared next to it. */
export const DERIVED_TOKENS = Object.freeze({
  '--ob-color-accent-soft': {
    value: 'color-mix(in oklch, var(--ob-color-accent) var(--ob-mix-accent-soft), transparent)',
    description: 'Accent tint for selected navigation and link hover. Derived from the accent.',
  },
  '--ob-color-selection': {
    value: 'color-mix(in oklch, var(--ob-color-accent) 28%, transparent)',
    description: 'Text selection highlight. Derived from the accent.',
  },
});

/** Every custom property a product may reference. */
export function knownCustomProperties(model) {
  return new Set([...model.list.map(t => t.cssName), ...Object.keys(DERIVED_TOKENS)]);
}

/** CSS value for a token: a var() reference for aliases, otherwise the literal. */
export function cssValue(model, token) {
  const target = aliasTarget(token, model.byPath);
  return target ? `var(${target.cssName})` : formatValue(token.type, token.value, token.ext);
}
