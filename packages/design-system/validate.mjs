// Design system validator for product code. No dependencies.
//
//   node packages/design-system/validate.mjs <files or folders...>
//
// Fails (exit 1, one "file:line: rule: message" per finding) on:
//   raw-colour         hex, rgb(), hsl(), oklch() and other colour literals in product code
//   unknown-class      ob-* class names that the component manifest does not define
//   unknown-token      var(--ob-*) references to custom properties that do not exist
//   underline          text-decoration: underline on links or buttons
//   select-arrow       appearance: none on a select (hand-rolled dropdown arrows)
//   missing-attribute  a component used without the attributes the manifest requires
//
// Files that belong to the design system itself are skipped; its gallery
// (demo/) is product-like and is checked.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { knownCustomProperties, loadTokens, readTokenFiles } from './lib/tokens.mjs';

export const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));
const CSS = new Set(['.css']);
const MARKUP = new Set(['.html', '.htm']);
const SCRIPT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage', 'dist', 'build', '.next', '.wrangler']);

const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX = /(^|[^\w&#-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![\w-])/i;
const CLASS_TOKEN = /(?<![\w#-])ob-[a-z0-9]+(?:(?:-|--|__)[a-z0-9]+)*(?![\w$-]|\{)/g;
const LINKISH = /(^|[\s,>+~(])(a|button)(?=$|[\s,.:#[>+~)])|\blink\b|btn|button|\[href|:link|:visited|role=["']?button/i;

/** The manifest classes, required attributes and token names the rules check against. */
export function loadRules(root = PACKAGE_DIR) {
  const manifest = JSON.parse(readFileSync(join(root, 'components.manifest.json'), 'utf8'));
  const classes = new Set(manifest.components.flatMap(c => [...c.classes, ...Object.values(c.variants).flat()]));
  const required = manifest.components.flatMap(c => c.required);
  const tokens = knownCustomProperties(loadTokens(readTokenFiles(join(root, 'tokens'))));
  return { classes, required, tokens, root };
}

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

// Replace comments with spaces so offsets (and line numbers) stay true.
const blank = match => match.replace(/[^\n]/g, ' ');

/** Blank every open...close span in linear time; an unterminated span runs to the end. */
export function blankBetween(text, open, close) {
  let out = '';
  let i = 0;
  for (;;) {
    const start = text.indexOf(open, i);
    if (start === -1) return out + text.slice(i);
    const found = text.indexOf(close, start + open.length);
    const end = found === -1 ? text.length : found + close.length;
    out += text.slice(i, start) + blank(text.slice(start, end));
    i = end;
  }
}

/** Bodies of <tag>...</tag> elements, found in linear time. Matches end tags like </script >. */
export function elementBodies(text, tag) {
  const lower = text.toLowerCase();
  const out = [];
  let i = 0;
  for (;;) {
    const start = lower.indexOf(`<${tag}`, i);
    if (start === -1) return out;
    const next = lower[start + tag.length + 1];
    if (next !== undefined && !/[\s>/]/.test(next)) { i = start + 1; continue; }
    const open = lower.indexOf('>', start);
    if (open === -1) return out;
    const close = lower.indexOf(`</${tag}`, open);
    const end = close === -1 ? text.length : close;
    out.push({ offset: open + 1, content: text.slice(open + 1, end) });
    i = end + 1;
  }
}

const stripCssComments = css => blankBetween(css, '/*', '*/');

/** Blank url(...) values in linear time, honouring quoted URLs; unterminated runs to the end. */
export function stripUrls(text) {
  const lower = text.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const start = lower.indexOf('url(', i);
    if (start === -1) return out + text.slice(i);
    let j = start + 4;
    while (text[j] === ' ' || text[j] === '\t') j += 1;
    const quote = text[j] === '"' || text[j] === "'" ? text[j] : null;
    if (quote) {
      const closeQuote = text.indexOf(quote, j + 1);
      j = closeQuote === -1 ? text.length : closeQuote + 1;
    }
    const close = text.indexOf(')', j);
    const end = close === -1 ? text.length : close + 1;
    out += text.slice(i, start) + blank(text.slice(start, end));
    i = end;
  }
}

/** Split CSS into style rules: { selector, body, offset }. At-rule blocks are walked through. */
export function cssRules(css) {
  const rules = [];
  const stack = [];
  let last = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      stack.push({ prelude: css.slice(last, i).trim(), start: i + 1 });
      last = i + 1;
    } else if (ch === '}') {
      const open = stack.pop();
      if (open && !open.prelude.startsWith('@')) rules.push({ selector: open.prelude, body: css.slice(open.start, i), offset: open.start });
      last = i + 1;
    } else if (ch === ';') {
      last = i + 1;
    }
  }
  return rules;
}

function checkDeclarations(body, selector, offset, report, rules, { inlineTag } = {}) {
  const clean = stripUrls(body);
  for (const match of clean.matchAll(/([-\w]+)\s*:\s*([^;{}]*)/g)) {
    const [, property, value] = match;
    const at = offset + match.index;
    if (COLOUR_FUNCTION.test(value) || HEX.test(` ${value}`)) report(at, 'raw-colour', `raw colour in "${property}: ${value.trim()}". Use a --ob-color-* token.`);
    if (/^text-decoration(-line)?$/i.test(property) && /underline/i.test(value) && (inlineTag ? /^(a|button)$/i.test(inlineTag) : LINKISH.test(selector))) {
      report(at, 'underline', 'links and buttons are never underlined.');
    }
    if (/^(-webkit-|-moz-)?appearance$/i.test(property) && /none/i.test(value) && (inlineTag ? /^select$/i.test(inlineTag) : /(^|[^\w-])select\b/i.test(selector))) {
      report(at, 'select-arrow', 'do not restyle a select. Wrap the native select in <span class="ob-select">.');
    }
  }
  for (const match of body.matchAll(/var\(\s*(--ob-[\w-]+)/g)) {
    if (!rules.tokens.has(match[1])) report(offset + match.index, 'unknown-token', `${match[1]} is not a design system token.`);
  }
}

function checkCss(css, offset, report, rules) {
  const clean = stripCssComments(css);
  for (const rule of cssRules(clean)) {
    for (const match of rule.selector.matchAll(/\.(ob-[\w-]+)/g)) {
      if (!rules.classes.has(match[1])) report(offset + rule.offset - rule.selector.length, 'unknown-class', `.${match[1]} is not in the component manifest.`);
    }
    checkDeclarations(rule.body, rule.selector, offset + rule.offset, report, rules);
  }
}

/**
 * Start tags in HTML or JSX: { tag, attrSource, index }. One pass, linear in
 * the input: quotes and {...} expressions are skipped as a whole, and an
 * unterminated tag ends the scan instead of being retried.
 */
export function* startTags(text) {
  let i = 0;
  while ((i = text.indexOf('<', i)) !== -1) {
    const name = /^[a-zA-Z][\w.-]{0,64}/.exec(text.slice(i + 1, i + 67));
    if (!name) { i += 1; continue; }
    let j = i + 1 + name[0].length;
    let quote = null;
    let depth = 0;
    for (; j < text.length; j += 1) {
      const ch = text[j];
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'" || (ch === '`' && depth > 0)) quote = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '>' && depth === 0) break;
    }
    if (j >= text.length) return;
    yield { tag: name[0], attrSource: text.slice(i + 1 + name[0].length, j), index: i };
    i = j + 1;
  }
}

const ATTRIBUTE = /([:@\w][-\w:.]*)(?:\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|"[^"]*"|'[^']*'|`[^`]*`|[^\s>]+))?/g;

/** Parse the attributes of one start tag: Map(lowercase name -> raw value). */
export function parseAttributes(source) {
  const out = new Map();
  for (const match of source.matchAll(ATTRIBUTE)) out.set(match[1].toLowerCase(), (match[2] ?? '').replace(/^["'`{]|["'`}]$/g, ''));
  return out;
}

const ALIASES = { classname: 'class', tabindex: 'tabindex', htmlfor: 'for' };

function checkMarkup(text, report, rules) {
  // Embedded CSS and inline style attributes.
  for (const body of elementBodies(text, 'style')) checkCss(body.content, body.offset, report, rules);
  for (const { tag, attrSource, index } of startTags(text)) {
    const attrs = new Map([...parseAttributes(attrSource)].map(([k, v]) => [ALIASES[k] ?? k, v]));
    const at = index;
    const style = attrs.get('style');
    if (style?.startsWith('{')) { // JSX style object
      if (/textDecoration\s*:\s*['"`][^'"`]*underline/.test(style) && /^(a|button|Link)$/.test(tag)) report(at, 'underline', 'links and buttons are never underlined.');
      if (/appearance\s*:\s*['"`]none/i.test(style) && /^select$/i.test(tag)) report(at, 'select-arrow', 'do not restyle a select. Wrap the native select in <span class="ob-select">.');
    } else if (style) {
      checkDeclarations(style, '', at, report, rules, { inlineTag: tag });
    }
    for (const name of ['fill', 'stroke', 'color', 'stop-color', 'bgcolor']) {
      const value = attrs.get(name);
      if (value && (COLOUR_FUNCTION.test(value) || HEX.test(` ${value}`))) report(at, 'raw-colour', `raw colour in ${name}="${value}". Use currentColor or a token.`);
    }
    const classes = (attrs.get('class') ?? '').match(CLASS_TOKEN) ?? [];
    for (const requirement of rules.required) {
      if (!classes.includes(requirement.class)) continue;
      if (requirement.tag && requirement.tag !== tag.toLowerCase()) continue; // rule applies to that element only
      if (requirement.element && requirement.element !== tag.toLowerCase()) {
        report(at, 'missing-attribute', `${requirement.class} must be used on a <${requirement.element}>.`);
        continue;
      }
      const missing = requirement.attributes.filter(a => !attrs.has(a));
      if (missing.length) report(at, 'missing-attribute', `${requirement.class} needs ${missing.join(', ')}.`);
    }
  }
}

function checkClassNames(text, report, rules) {
  const contexts = [
    /\bclass(?:Name)?[ \t]{0,8}=[ \t]{0,8}\{?[ \t]{0,8}(["'`])([^"'`]{0,2000})\1/g,
    /classList\.(?:add|remove|toggle|replace|contains)\(([^()\n]{0,500})\)/g,
  ];
  for (const pattern of contexts) {
    for (const match of text.matchAll(pattern)) {
      const value = match[match.length - 1];
      for (const token of value.matchAll(CLASS_TOKEN)) {
        if (!rules.classes.has(token[0])) report(match.index, 'unknown-class', `${token[0]} is not in the component manifest.`);
      }
    }
  }
}

function checkScript(text, report, rules) {
  checkMarkup(text, report, rules); // JSX and HTML templates
  for (const match of text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const value = match[2];
    if (/^\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$/i.test(value) || COLOUR_FUNCTION.test(value) || /:\s*#[0-9a-f]{3,8}\b/i.test(value)) {
      report(match.index, 'raw-colour', `raw colour in string "${value.slice(0, 60)}". Use a --ob-color-* token.`);
    }
  }
  for (const match of text.matchAll(/var\(\s*(--ob-[\w-]+)/g)) {
    if (!rules.tokens.has(match[1])) report(match.index, 'unknown-token', `${match[1]} is not a design system token.`);
  }
}

/** Check one file's text. Returns findings: { file, line, rule, message }. */
export function validateSource(text, file, rules) {
  const findings = [];
  const seen = new Set();
  const report = (offset, rule, message) => {
    const line = lineAt(text, offset);
    const key = `${line}|${rule}|${message}`;
    if (!seen.has(key)) findings.push({ file, line, rule, message });
    seen.add(key);
  };
  const ext = extname(file).toLowerCase();
  if (CSS.has(ext)) checkCss(text, 0, report, rules);
  else if (MARKUP.has(ext)) {
    const withoutComments = blankBetween(text, '<!--', '-->');
    checkMarkup(withoutComments, report, rules);
    checkClassNames(withoutComments, report, rules);
    for (const body of elementBodies(withoutComments, 'script')) {
      checkScript(body.content, (o, r, m) => report(body.offset + o, r, m), rules);
    }
  } else if (SCRIPT.has(ext)) {
    const withoutComments = blankBetween(text, '/*', '*/').replace(/(^|[^:\\])\/\/[^\n]*/g, blank);
    checkScript(withoutComments, report, rules);
    checkClassNames(withoutComments, report, rules);
  }
  return findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

/** True for files that are part of the design system itself (not its gallery). */
export function isSystemFile(file, root = PACKAGE_DIR) {
  const rel = relative(root, resolve(file));
  return !rel.startsWith('..') && !rel.startsWith(sep) && rel !== '' && !rel.startsWith(`demo${sep}`);
}

/** Expand files and folders into the files the validator understands. */
export function collectFiles(paths, root = PACKAGE_DIR) {
  const out = [];
  const visit = path => {
    const stat = statSync(path);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(path).sort()) {
        if (!SKIP_DIRS.has(entry) && !entry.startsWith('.')) visit(join(path, entry));
      }
    } else {
      const ext = extname(path).toLowerCase();
      if ((CSS.has(ext) || MARKUP.has(ext) || SCRIPT.has(ext)) && !isSystemFile(path, root) && !/\.test\.[mc]?[jt]sx?$/.test(path)) out.push(path);
    }
  };
  paths.forEach(visit);
  return out;
}

export function validatePaths(paths, rules = loadRules()) {
  return collectFiles(paths, rules.root).flatMap(file => validateSource(readFileSync(file, 'utf8'), file, rules));
}

export function main(argv, { log = console.log, error = console.error, cwd = process.cwd() } = {}) {
  if (argv.length === 0 || argv.includes('--help')) {
    log('Usage: node packages/design-system/validate.mjs <files or folders...>');
    return argv.length === 0 ? 2 : 0;
  }
  let findings;
  try {
    findings = validatePaths(argv.map(p => resolve(cwd, p)));
  } catch (cause) {
    error(`validate: ${cause.message}`);
    return 2;
  }
  for (const f of findings) error(`${relative(cwd, f.file)}:${f.line}: ${f.rule}: ${f.message}`);
  if (findings.length) {
    error(`\n${findings.length} design system problem(s). See packages/design-system/dist/AGENT-GUIDE.md.`);
    return 1;
  }
  log('Design system check passed.');
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
