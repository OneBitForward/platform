// Design system validator: a conformance lint for product code. It is not a
// security control; it catches mistakes, not attackers. No dependencies.
// The build copies this file unchanged to dist/validate.mjs next to
// dist/validate-rules.json, so a product can vendor dist/ alone.
//
//   node validate.mjs <files or folders...>
//
// Errors (exit 1, one "file:line: rule: message" per finding):
//   raw-colour         hex, rgb(), hsl(), oklch(), color() and other colour functions, and CSS
//                      named colours in colour properties, in CSS, SCSS, HTML, SVG and scripts
//   unknown-class      ob-* class names the component manifest does not define
//   unknown-token      var(--ob-*) references to custom properties that do not exist
//   token-override     redefining a --ob-* custom property outside the design system
//   underline          text-decoration: underline on links or buttons
//   data-url           a data: URL in CSS url(), image-set(), src() or @import, in a style attribute or
//                      JSX style object, or in a script string holding url(data:...): a strict
//                      Content-Security-Policy blocks it
//   remote-font        a font loaded from another origin: an https:// or // URL in @font-face src,
//                      an @import or <link> of a font service such as Google Fonts, or a
//                      <link rel="preload" as="font"> of another origin. CSS escapes, HTML character
//                      references, "\" used as "/" and IDNA-ignored characters are undone first; font
//                      services are matched by exact host name. Not detected: fonts loaded by
//                      script, an @import or <link> of an origin that is not a known font service,
//                      URLs in custom properties or script strings, non-literal JSX hrefs
//   select-arrow       appearance: none on a select (hand-rolled dropdown arrows)
//   missing-attribute  a component used without the attributes the manifest requires
//   root-attribute     data-character, data-accent or data-theme with a value that does not exist
// Warnings (printed, exit code unchanged):
//   deprecated         a deprecated class or token; the message names its replacement
//
// Exit 2 on bad input: no paths, a missing path, an explicitly named file of
// an unsupported type, a file larger than 2 MB, or no supported file to check.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TAG = 2048;
const MAX_DEPTH = 64; // CSS nesting levels whose selectors are recorded as context // longest start tag the markup scanner looks through
const STYLE = new Set(['.css', '.scss']);
const MARKUP = new Set(['.html', '.htm', '.svg']);
const SCRIPT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte']);
export const SUPPORTED = new Set([...STYLE, ...MARKUP, ...SCRIPT]);
const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage']);

export const NAMED_COLOURS = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood '
  + 'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey '
  + 'darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey '
  + 'darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite '
  + 'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon '
  + 'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue '
  + 'lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid '
  + 'mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin '
  + 'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff '
  + 'peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver '
  + 'skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow '
  + 'yellowgreen').split(' '));
const COLOUR_PROPERTY = /^(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|fill|stroke|(box|text)-shadow|caret-color|accent-color|column-rule(-color)?|text-decoration(-color)?|text-emphasis(-color)?|stop-color|flood-color|lighting-color|scrollbar-color|-webkit-tap-highlight-color)$/;
const COLOUR_ATTRIBUTES = ['fill', 'stroke', 'color', 'stop-color', 'flood-color', 'lighting-color', 'bgcolor'];
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX = /(^|[^\w&#-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![\w-])/i;
const HEX_ONLY = /^\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$/i;
const HEX_IN_TEXT = /(^|[\s(,:'"`])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![\w-])/i;
const CLASS_TOKEN = /(?<![\w#-])ob-[a-z0-9]+(?:(?:-|--|__)[a-z0-9]+)*(?![\w$-]|\{)/g;
// data: URLs in url(), src(), image-set() and @import. Each pattern is linear: no
// two adjacent repeats over the same characters, no [^x]* after a repeated prefix.
const DATA_URL = /(?:-webkit-)?(?:url|src|image-set)\(\s*(?:["']\s*)?data:/i;
const QUOTED_DATA = /["']\s*data:/i;
const IMAGE_SET = /image-set\(/i;
const CSS_CONTINUATION = /\\(?:\r\n|[\n\r\f])/g;

/**
 * True when CSS text (a declaration value, an @import prelude or a script string
 * holding CSS) loads a data: URL. Line continuations and CSS escapes are undone
 * first, so da\<newline>ta: and \64 ata: are seen.
 */
export function hasDataUrl(text, { quoted = false } = {}) {
  const value = decodeCssEscapes(text.replace(CSS_CONTINUATION, ''));
  return DATA_URL.test(value) || ((quoted || IMAGE_SET.test(value)) && QUOTED_DATA.test(value));
}
// Fonts from another origin. Linear, like DATA_URL: the optional quote group
// carries its own \s*, and the scheme class stops at "(" and ":". A special
// scheme (http, https, ws, wss, ftp) needs no slashes at all: a URL parser
// skips any number of "/" or "\" after it ("https:evil.test" is remote).
const REMOTE_URL = /url\(\s*(?:["']\s*)?(?:(?:https?|wss?|ftp):|(?:[a-z][\w+.-]*:)?\/\/)/i;
const REMOTE_HREF = /^\s*["']?(?:(?:https?|wss?|ftp):|(?:[a-z][\w+.-]*:)?\/\/)/i;
/** Font services a product must not load from at run time, compared with a URL's host name exactly. */
export const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'use.typekit.net', 'p.typekit.net', 'fonts.bunny.net', 'fonts.cdnfonts.com',
  'api.fontshare.com', 'cdn.fontshare.com', 'fast.fonts.net', 'use.fontawesome.com', 'ka-f.fontawesome.com'];
const FONT_HOST_SET = new Set(FONT_HOSTS);
// Code points a URL parser (IDNA) drops from a host: soft hyphen, combining grapheme joiner,
// Mongolian variation selectors, zero-width space and joiners, word joiner, variation selectors, BOM.
const IDNA_IGNORED = /[\u00AD\u034F\u180B-\u180F\u200B-\u200D\u2060\uFE00-\uFE0F\uFEFF]/g;
// Browsers read "\" as "/" in http(s) URLs and drop tabs and line breaks, so normalise before matching.
const urlForm = text => text.replace(/\\/g, '/').replace(/[\t\n\r]/g, '').replace(IDNA_IGNORED, '');
const ENTITY = /&(?:#[xX]([0-9a-fA-F]{1,6})|#(\d{1,7})|(sol|colon|period|amp|bsol|Tab|NewLine|NoBreak|shy|ZeroWidthSpace|zwnj|zwj));?/g;
const NAMED_ENTITY = { sol: '/', colon: ':', period: '.', amp: '&', bsol: '\\', Tab: '\t', NewLine: '\n', NoBreak: '\u2060', shy: '\u00AD', ZeroWidthSpace: '\u200B', zwnj: '\u200C', zwj: '\u200D' };
/** Decode the character references an attribute value may use to hide "//" or ":". */
export const decodeEntities = text => text.replace(ENTITY, (_, hex, dec, name) => (name ? NAMED_ENTITY[name]
  : String.fromCodePoint(Math.min(Number.parseInt(hex ?? dec, hex ? 16 : 10), 0x10ffff) || 0xfffd)));
// Anchored, so it looks at the start of the value only: one pass, no URL constructor on hostile input.
const PERCENT_RUN = /(?:%[0-9a-fA-F]{2})+/g;
const UTF8 = new TextDecoder('utf-8', { fatal: false });
const AUTHORITY = /^\s*["']?(?:(?:https?|wss?|ftp):\/*|(?:[a-z][\w+.-]{0,30}:)?\/\/)([^/?#\s"'()]{0,256})/i;

/**
 * The host name of a remote URL, normalised the way a URL parser compares it
 * (lower case, user info and port removed, trailing dots removed, IDNA-ignored
 * characters dropped, full-width forms folded), or null for a local URL.
 */
export function urlHost(value) {
  const match = AUTHORITY.exec(urlForm(value));
  if (!match) return null;
  let host = match[1];
  host = host.slice(host.lastIndexOf('@') + 1);
  host = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  // A run of %XX bytes is UTF-8, as a URL parser reads it (%E3%80%82 is the ideographic full stop).
  host = host.replace(PERCENT_RUN, run => UTF8.decode(Uint8Array.from(run.slice(1).split('%'), hex => Number.parseInt(hex, 16)))).replace(IDNA_IGNORED, '');
  host = host.normalize('NFKC').replace(/[\u3002\uFF0E\uFF61]/g, '.').toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

/** The listed font service a URL points at, compared by exact host name, or undefined. */
export function fontService(value) {
  const host = urlHost(value);
  return host !== null && FONT_HOST_SET.has(host) ? host : undefined;
}

/** The URL of an @import prelude: what follows @import, url( and an optional quote. */
const importTarget = text => text.replace(/^\s*@import\s*/i, '').replace(/^url\(\s*/i, '');
const SELF_HOST = 'Self-host it: serve the design system\'s dist/fonts/ from your own origin and load the fonts stylesheet for your character (see AGENT-GUIDE.md, Fonts).';

// Host-overridable custom properties: a host may repoint these (in CSS) to where it serves the files.
const HOST_PROPERTY = /^--ob-mask-[a-z0-9-]+$/;
const LINKISH = /(^|[\s,>+~(&])(a|button)(?=$|[\s,.:#[>+~)])|\blink\b|btn|button|\[href|:link|:visited|role=["']?button/i;
const ROOT_ATTRIBUTES = ['data-character', 'data-accent', 'data-theme'];

/** Load the generated rules: validate-rules.json beside this file, or dist/validate-rules.json. */
export function loadRules(dir = MODULE_DIR) {
  const file = [join(dir, 'validate-rules.json'), join(dir, 'dist', 'validate-rules.json')].find(existsSync);
  if (!file) throw new Error(`validate-rules.json not found next to ${dir}`);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const packageRoot = [dir, resolve(dir, '..')].find((root, i) => (i === 0 || basename(dir) === 'dist') && isDesignSystemPackage(root));
  return {
    classes: new Set(data.classes),
    tokens: new Set(data.tokens),
    required: data.required,
    attributes: data.attributes,
    deprecated: new Map([...Object.entries(data.deprecated.classes), ...Object.entries(data.deprecated.tokens)]),
    // Inside the real package its own files are skipped (except the gallery).
    // A vendored copy skips exactly its own files, by name and content hash.
    isOwnFile: packageRoot ? path => isSystemFile(path, packageRoot) : vendoredFiles(dirname(file), data.files ?? {}),
  };
}

export const PACKAGE_NAME = '@onebitforward/design-system';

/** True only for the real design system package: its package.json name and the manifest beside it. */
export function isDesignSystemPackage(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name === PACKAGE_NAME && existsSync(join(root, 'components.manifest.json'));
  } catch {
    return false;
  }
}

const sha256 = path => `sha256-${createHash('sha256').update(readFileSync(path)).digest('base64')}`;

/** A predicate for a vendored copy's own files: listed by name, in its folder, with the shipped content. */
export function vendoredFiles(folder, files) {
  // A plain file name, or one level down in masks/ or fonts/ (the shipped mask images and font files). Never "..".
  const own = new Map(Object.entries(files).filter(([name]) => /^(?:(?:masks|fonts)\/)?[\w-]+(?:\.[\w-]+)+$/.test(name)).map(([name, hash]) => [join(resolve(folder), ...name.split('/')), hash]));
  return path => {
    const hash = own.get(resolve(path));
    return hash !== undefined && sha256(path) === hash;
  };
}

// ---------- Shared helpers (all linear) ----------

/** Offsets where each line starts; lineOf() finds a line by binary search. */
export function lineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

export function lineOf(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

const blank = text => text.replace(/[^\n]/g, ' ');

/** Blank every open...close span; an unterminated span runs to the end. */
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

/** Blank url(...) values, honouring quoted URLs; an unterminated url( runs to the end. */
export function stripUrls(text) {
  const lower = text.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const start = lower.indexOf('url(', i);
    if (start === -1) return out + text.slice(i);
    let j = start + 4;
    while (text[j] === ' ' || text[j] === '\t') j += 1;
    if (text[j] === '"' || text[j] === "'") {
      const closeQuote = text.indexOf(text[j], j + 1);
      j = closeQuote === -1 ? text.length : closeQuote + 1;
    }
    const close = text.indexOf(')', j);
    const end = close === -1 ? text.length : close + 1;
    out += text.slice(i, start) + blank(text.slice(start, end));
    i = end;
  }
}

/** Decode CSS escapes (\23 or \#) so escaped colours and names are still seen. */
// A hex escape may be followed by one whitespace (CR LF counts as one), which it consumes.
export const decodeCssEscapes = text => text.replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|\\([^\n0-9a-fA-F])/g,
  (_, hex, char) => (hex ? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff) || 0xfffd) : char));

// ---------- CSS ----------

/** Blank CSS comments (and SCSS // comments) outside strings, in one pass. */
function blankCssComments(text, scss) {
  const ranges = [];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote || ch === '\n') quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      ranges.push([i, end === -1 ? text.length : end + 2]);
      i = (end === -1 ? text.length : end + 2) - 1;
    } else if (scss && ch === '/' && text[i + 1] === '/' && text[i - 1] !== ':') {
      const end = text.indexOf('\n', i);
      ranges.push([i, end === -1 ? text.length : end]);
      i = (end === -1 ? text.length : end) - 1;
    }
  }
  let out = '';
  let last = 0;
  for (const [s, e] of ranges) { out += text.slice(last, s) + blank(text.slice(s, e)); last = e; }
  return out + text.slice(last);
}

const isImport = piece => /^@import\b/i.test(decodeCssEscapes(piece.trimStart().slice(0, 40)));

/**
 * Scan CSS in one pass. Returns preludes (selectors and at-rules, with offsets),
 * top-level @import statements (imports) and declarations { property, value, offset, context } where context is the
 * enclosing selectors joined. Declarations directly inside at-rules such as
 * @font-face, @property and @page are included.
 */
export function scanCss(text, { scss = false, inline = false } = {}) {
  const clean = blankCssComments(text, scss);
  const preludes = [];
  const declarations = [];
  const imports = [];
  const stack = inline ? [{ prelude: '', context: '' }] : [];
  let segment = 0;
  let quote = null;
  let parens = 0;
  let overflow = 0;
  const declaration = (start, end) => {
    const piece = clean.slice(start, end);
    const lead = piece.length - piece.trimStart().length;
    if (!stack.length && isImport(piece)) { imports.push({ text: piece, offset: start + lead }); return; }
    if (!stack.length && !scss) return; // SCSS allows $variables at the top level
    const context = stack.at(-1)?.context || stack.at(-1)?.prelude.slice(0, 200) || '';
    const colon = piece.indexOf(':');
    const property = colon < 1 ? '' : piece.slice(0, colon).trim();
    if (colon < 1 || !/^[-$\w\\]+$/.test(property)) {
      // Not a declaration (for example an SCSS @include): still look for colour literals.
      if (piece.trim()) declarations.push({ property: '', value: piece, offset: start + lead, valueOffset: start, context });
      return;
    }
    declarations.push({ property, value: piece.slice(colon + 1), offset: start + lead, valueOffset: start + colon + 1, context });
  };
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote || ch === '\n') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') parens += 1;
    else if (ch === ')') parens = Math.max(0, parens - 1);
    else if (ch === ';' && parens === 0) { declaration(segment, i); segment = i + 1; }
    else if (ch === '{') {
      const raw = clean.slice(segment, i);
      const prelude = raw.trim();
      preludes.push({ text: prelude, offset: segment + raw.length - raw.trimStart().length });
      // Context: the enclosing selectors, innermost first, capped in length and
      // depth: past MAX_DEPTH levels the context is no longer recorded, so deep
      // nesting costs constant memory per level.
      const parent = stack.at(-1)?.context ?? '';
      if (stack.length >= MAX_DEPTH) overflow += 1;
      else stack.push({ prelude, context: prelude.startsWith('@') ? parent : `${prelude.slice(0, 500)} ${parent}`.slice(0, 1000) });
      segment = i + 1;
      parens = 0;
    } else if (ch === '}') {
      declaration(segment, i);
      if (overflow > 0) overflow -= 1; else stack.pop();
      segment = i + 1;
      parens = 0;
    }
  }
  declaration(segment, clean.length);
  return { preludes, declarations, imports };
}

function colourIn(value, property) {
  if (COLOUR_FUNCTION.test(value) || HEX.test(` ${value}`)) return true;
  if (!COLOUR_PROPERTY.test(property) && !property.startsWith('$')) return false;
  for (const word of value.matchAll(/(?<![\w-])[a-z]+(?![\w-])/gi)) if (NAMED_COLOURS.has(word[0].toLowerCase())) return true;
  return false;
}

/** A --ob-mask-* property the manifest lets a host repoint. */
const isHostProperty = (name, ctx) => HOST_PROPERTY.test(name) && ctx.rules.tokens.has(name);

const reportDataUrl = (ctx, at, where) => ctx.report(at, 'data-url', `data: URL in ${where}. A strict Content-Security-Policy blocks it; serve the file from your own origin.`);

function checkDeclaration(d, ctx, { inlineTag } = {}) {
  const property = decodeCssEscapes(d.property).toLowerCase();
  const value = decodeCssEscapes(stripUrls(d.value));
  const at = d.offset;
  if (property.startsWith('--ob-') && !isHostProperty(property, ctx)) ctx.report(at, 'token-override', `${property} is a design system token; products must not redefine it.`);
  if (hasDataUrl(d.value)) reportDataUrl(ctx, at, `"${property || 'declaration'}"`);
  // The at-rule name may be escaped too (@font-\66 ace, @\66ont-face).
  // Only the start is decoded (bounded work per declaration); nine escaped letters fit in 120 characters.
  if (d.context.startsWith('@') && /^@font-face\b/i.test(decodeCssEscapes(d.context.slice(0, 120)))) {
    // The raw piece when the property itself is escaped (s\72 c: src), so the escape is undone first.
    const css = urlForm(decodeCssEscapes((property ? `${property}:${d.value}` : d.value).replace(CSS_CONTINUATION, '')));
    if (/^\s*src\s*:/i.test(css) && REMOTE_URL.test(css)) ctx.report(at, 'remote-font', `@font-face loads a font from another origin. ${SELF_HOST}`);
  }
  if (colourIn(value, property)) ctx.report(at, 'raw-colour', `raw colour in "${property}: ${value.trim().slice(0, 80)}". Use a --ob-color-* token.`);
  if (/^text-decoration(-line)?$/.test(property) && /underline/i.test(value) && (inlineTag ? /^(a|button)$/i.test(inlineTag) : LINKISH.test(d.context))) {
    ctx.report(at, 'underline', 'links and buttons are never underlined in product code; the system underlines running-text links itself.');
  }
  if (/^(-webkit-|-moz-)?appearance$/.test(property) && /none/i.test(value) && (inlineTag ? /^select$/i.test(inlineTag) : /(^|[^\w-])select\b/i.test(d.context))) {
    ctx.report(at, 'select-arrow', 'do not restyle a select. Wrap the native select in <span class="ob-select">.');
  }
  for (const match of value.matchAll(/var\(\s*(--ob-[\w-]+)/g)) ctx.token(match[1], d.valueOffset);
}

function checkCss(text, base, ctx, options = {}) {
  const { preludes, declarations, imports } = scanCss(text, options);
  // @import "data:..." needs no url(): any quoted data: URL in the prelude counts.
  // A "{" inside the URL (url(data:text/css,a{})) makes the scanner read the @import as a block prelude.
  for (const i of [...imports, ...preludes.filter(p => isImport(p.text))]) {
    if (hasDataUrl(i.text, { quoted: true })) reportDataUrl(ctx, base + i.offset, '@import');
    const host = fontService(importTarget(decodeCssEscapes(i.text.replace(CSS_CONTINUATION, ''))));
    if (host) ctx.report(base + i.offset, 'remote-font', `@import loads fonts from ${host}. ${SELF_HOST}`);
  }
  for (const p of preludes) {
    if (p.text.startsWith('@')) continue;
    for (const match of decodeCssEscapes(p.text).matchAll(/\.(ob-[\w-]+)/g)) ctx.className(match[1], base + p.offset);
  }
  for (const d of declarations) checkDeclaration({ ...d, offset: base + d.offset, valueOffset: base + d.valueOffset }, ctx, options);
}

// ---------- Markup ----------

/** Bodies of <tag>...</tag> elements. Matches end tags such as </script >. */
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

/**
 * Start tags in HTML or JSX: { tag, attrSource, index }. Quotes and {...}
 * expressions are skipped as a whole. A tag that does not close within
 * MAX_TAG characters, or meets a new "<" outside quotes, is skipped and the
 * scan resumes, so one broken tag never hides the rest of the file.
 */
export function* startTags(text) {
  // Lookahead budget: once spent (only on hostile input), a broken tag resumes
  // where its scan stopped instead of at the next "<", which keeps the scan linear.
  let budget = 8 * text.length + 65536;
  let i = text.indexOf('<');
  while (i !== -1) {
    const name = /^[a-zA-Z][\w.-]{0,63}/.exec(text.slice(i + 1, i + 65));
    if (!name) { i = text.indexOf('<', i + 1); continue; }
    const limit = Math.min(text.length, i + MAX_TAG);
    let j = i + 1 + name[0].length;
    let quote = null;
    let depth = 0;
    let end = -1;
    let restart = -1;
    for (; j < limit; j += 1) {
      const ch = text[j];
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'" || (ch === '`' && depth > 0)) quote = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '<' && depth === 0) { restart = j; break; }
      else if (ch === '>' && depth === 0) { end = j; break; }
    }
    budget -= j - i;
    if (end === -1) {
      i = restart !== -1 ? restart : text.indexOf('<', budget > 0 ? i + 1 : j);
      continue;
    }
    yield { tag: name[0], attrSource: text.slice(i + 1 + name[0].length, end), index: i };
    i = text.indexOf('<', end + 1);
  }
}

const ATTRIBUTE = /([:@\w][-\w:.]*)(?:\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|"[^"]*"|'[^']*'|`[^`]*`|[^\s>]+))?/g;
const ALIASES = { classname: 'class', htmlfor: 'for' };

/** Parse the attributes of one start tag: Map(lowercase name -> raw value). */
export function parseAttributes(source) {
  const out = new Map();
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1].toLowerCase();
    out.set(ALIASES[name] ?? name, (match[2] ?? '').replace(/^["'`{]|["'`}]$/g, ''));
  }
  return out;
}

function checkMarkup(text, ctx) {
  for (const body of elementBodies(text, 'style')) checkCss(body.content, body.offset, ctx);
  for (const { tag, attrSource, index } of startTags(text)) {
    const attrs = parseAttributes(attrSource);
    const style = attrs.get('style');
    if (style?.startsWith('{')) { // JSX style object
      // In a script file its strings are checked one by one in checkScript.
      if (!ctx.inScript && hasDataUrl(style)) reportDataUrl(ctx, index, 'a style value');
      if (/textDecoration\s*:\s*['"`][^'"`]*underline/.test(style) && /^(a|button|Link)$/.test(tag)) ctx.report(index, 'underline', 'links and buttons are never underlined in product code; the system underlines running-text links itself.');
      if (/appearance\s*:\s*['"`]none/i.test(style) && /^select$/i.test(tag)) ctx.report(index, 'select-arrow', 'do not restyle a select. Wrap the native select in <span class="ob-select">.');
    } else if (style) {
      for (const d of scanCss(style, { inline: true }).declarations) checkDeclaration({ ...d, offset: index, valueOffset: index }, ctx, { inlineTag: tag });
    }
    for (const name of COLOUR_ATTRIBUTES) {
      const value = attrs.get(name);
      if (value && !/^(currentcolor|none|inherit|transparent)$/i.test(value.trim()) && colourIn(value, 'color')) {
        ctx.report(index, 'raw-colour', `raw colour in ${name}="${value}". Use currentColor or a token.`);
      }
    }
    for (const name of ROOT_ATTRIBUTES) {
      const value = attrs.get(name);
      const allowed = ctx.rules.attributes[name];
      if (value !== undefined && allowed && !attrSource.includes(`${name}={`) && !allowed.includes(value)) {
        ctx.report(index, 'root-attribute', `${name}="${value}" does not exist. Use one of ${allowed.join(', ')}.`);
      }
    }
    if (tag.toLowerCase() === 'link' && attrs.has('href')) {
      const href = urlForm(decodeEntities(attrs.get('href')));
      const host = fontService(href);
      const rel = decodeEntities(attrs.get('rel') ?? '');
      const connects = /(?:^|\s)(?:preconnect|dns-prefetch)(?:\s|$)/i.test(rel);
      if (host && connects) ctx.report(index, 'remote-font', `<link rel="${/preconnect/i.test(rel) ? 'preconnect' : 'dns-prefetch'}"> connects to the font service ${host}. Self-hosted fonts need no connection to another origin; remove it and serve the design system's dist/fonts/ from your own origin.`);
      else if (host) ctx.report(index, 'remote-font', `<link> loads from the font service ${host}. ${SELF_HOST}`);
      else if (/^font$/i.test(decodeEntities(attrs.get('as') ?? '')) && REMOTE_HREF.test(href)) ctx.report(index, 'remote-font', `<link rel="preload" as="font"> points at another origin. ${SELF_HOST}`);
    }
    const classValue = attrs.get('class') ?? '';
    const classes = classValue.match(CLASS_TOKEN) ?? [];
    for (const name of classes) ctx.className(name, index);
    for (const requirement of ctx.rules.required) {
      if (!classes.includes(requirement.class)) continue;
      if (requirement.tag && requirement.tag !== tag.toLowerCase()) continue; // applies to that element only
      if (requirement.element && requirement.element !== tag.toLowerCase()) {
        ctx.report(index, 'missing-attribute', `${requirement.class} must be used on a <${requirement.element}>.`);
        continue;
      }
      const missing = requirement.attributes.filter(a => !attrs.has(a));
      if (missing.length) ctx.report(index, 'missing-attribute', `${requirement.class} needs ${missing.join(', ')}.`);
    }
  }
}

// ---------- Scripts ----------

/**
 * Scan JavaScript or TypeScript in one pass. Returns the code with comments
 * blanked and every string: quoted strings and each text part of a template
 * literal, including multi-line templates and nested ${...} expressions.
 * Quoted strings end at a newline. Regular expression literals are not
 * recognised (a quote inside one may hide the rest of that line).
 */
export function scanScript(text) {
  const strings = [];
  const comments = [];
  const stack = [{ kind: 'code', depth: 0 }];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const top = stack.at(-1);
    const ch = text[i];
    if (top.kind === 'template') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') { strings.push({ value: text.slice(top.start, i), start: top.start }); stack.pop(); i += 1; continue; }
      if (ch === '$' && text[i + 1] === '{') { strings.push({ value: text.slice(top.start, i), start: top.start }); stack.push({ kind: 'code', depth: 0, inTemplate: true }); i += 2; continue; }
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      comments.push([i, end === -1 ? n : end]);
      i = end === -1 ? n : end;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      comments.push([i, end === -1 ? n : end + 2]);
      i = end === -1 ? n : end + 2;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && text[j] !== ch && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      strings.push({ value: text.slice(i + 1, Math.min(j, n)), start: i + 1, end: Math.min(j + 1, n) });
      i = text[j] === ch ? j + 1 : j;
    } else if (ch === '`') {
      stack.push({ kind: 'template', start: i + 1 });
      i += 1;
    } else if (ch === '{') {
      top.depth += 1;
      i += 1;
    } else if (ch === '}') {
      if (top.inTemplate && top.depth === 0) { stack.pop(); stack.at(-1).start = i + 1; } else top.depth = Math.max(0, top.depth - 1);
      i += 1;
    } else {
      i += 1;
    }
  }
  const open = stack.at(-1);
  if (open.kind === 'template') strings.push({ value: text.slice(open.start), start: open.start });
  let code = '';
  let last = 0;
  for (const [s, e] of comments) { code += text.slice(last, s) + blank(text.slice(s, e)); last = e; }
  return { code: code + text.slice(last), strings };
}

/** Decode \xHH, \uHHHH and \u{H...} in a script string, so "url(\x64ata:...)" is seen. */
const decodeJsEscapes = text => text.replace(/\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})|\\u\{([0-9a-fA-F]{1,6})\}/g,
  (_, x, u, braced) => String.fromCodePoint(Math.min(Number.parseInt(x ?? u ?? braced, 16), 0x10ffff)));

// href, xlink:href and xlinkHref with "=" or ":"; to only as a JSX attribute (to="#x", to={"#x"}):
// whitespace or the line start before it, "=" straight after it. Never `to:` or `to =`.
const URL_PROPERTY = /(?:(?:^|[^\w$:-])(?:href|xlink:href|xlinkHref)\s*[=:]|(?:^|\s)to=)\s*(?:\{\s*)?$/;
const FRAGMENT = /^#[A-Za-z0-9_-]+$/;

/**
 * True for a string that is a link target, not a colour: the whole string is a
 * URL fragment (#feed) and, on the same line just before its opening quote,
 * stands href, xlink:href, xlinkHref or to with "=" or ":" (one "{" allowed).
 * Purely local: no guessing at tags inside code.
 */
function linkFragment(code, s) {
  if (!FRAGMENT.test(s.value) || !`'"\``.includes(code[s.start - 1])) return false;
  // At most 80 characters back, cut at the last newline: constant work per string.
  const before = code.slice(Math.max(0, s.start - 81), s.start - 1);
  return URL_PROPERTY.test(before.slice(before.lastIndexOf('\n') + 1));
}

function checkScript(text, base, ctx) {
  const { code, strings } = scanScript(text);
  const shifted = { ...ctx, inScript: true, report: (o, r, m) => ctx.report(base + o, r, m), className: (c, o) => ctx.className(c, base + o), token: (t, o) => ctx.token(t, base + o) };
  checkMarkup(code, shifted);
  for (const match of code.matchAll(/classList\.(?:add|remove|toggle|replace|contains)\(([^()\n]{0,500})\)/g)) {
    for (const token of match[1].matchAll(CLASS_TOKEN)) shifted.className(token[0], match.index);
  }
  for (const s of strings) {
    const value = s.value;
    const hit = !linkFragment(code, s) && (COLOUR_FUNCTION.exec(value) ?? HEX_IN_TEXT.exec(value) ?? HEX_ONLY.exec(value));
    if (hit) {
      shifted.report(s.start + hit.index + (hit[1]?.length ?? 0), 'raw-colour', `raw colour in string "${value.trim().slice(0, 60)}". Use a --ob-color-* token.`);
    }
    for (const match of value.matchAll(/var\(\s*(--ob-[\w-]+)/g)) shifted.token(match[1], s.start + match.index);
    if (hasDataUrl(decodeJsEscapes(value))) reportDataUrl(shifted, s.start, 'a style value');
    if (/^--ob-[\w-]+$/.test(value) && !isHostProperty(value, ctx)) {
      const after = code.slice(s.end ?? s.start, (s.end ?? s.start) + 8).trimStart();
      const before = code.slice(Math.max(0, s.start - 24), s.start - 1).trimEnd();
      const objectKey = after.startsWith(':') && /[{,]$/.test(before);
      if (objectKey || /setProperty\(\s*$/.test(before)) shifted.report(s.start, 'token-override', `${value} is a design system token; products must not redefine it.`);
    }
  }
}

// ---------- Files ----------

/** Check one file's text. Returns findings: { file, line, rule, message, severity }. */
export function validateSource(text, file, rules) {
  if (text.length > MAX_BYTES) throw new RangeError(`${file} is larger than 2 MB; split it or exclude it.`);
  const starts = lineStarts(text);
  const findings = [];
  const seen = new Set();
  const report = (offset, rule, message, severity = 'error') => {
    const line = lineOf(starts, offset);
    const key = `${line}|${rule}|${message}`;
    if (!seen.has(key)) findings.push({ file, line, rule, message, severity });
    seen.add(key);
  };
  const ctx = {
    rules,
    report,
    className(name, offset) {
      if (rules.deprecated.has(name)) report(offset, 'deprecated', `${name} is deprecated; use ${rules.deprecated.get(name)}.`, 'warning');
      else if (!rules.classes.has(name)) report(offset, 'unknown-class', `${name} is not in the component manifest.`);
    },
    token(name, offset) {
      if (rules.deprecated.has(name)) report(offset, 'deprecated', `${name} is deprecated; use ${rules.deprecated.get(name)}.`, 'warning');
      else if (!rules.tokens.has(name)) report(offset, 'unknown-token', `${name} is not a design system token.`);
    },
  };
  const ext = extname(file).toLowerCase();
  if (STYLE.has(ext)) checkCss(text, 0, ctx, { scss: ext === '.scss' });
  else if (MARKUP.has(ext)) {
    const withoutComments = blankBetween(text, '<!--', '-->');
    checkMarkup(withoutComments, ctx);
    for (const body of elementBodies(withoutComments, 'script')) checkScript(body.content, body.offset, ctx);
  } else if (SCRIPT.has(ext)) {
    checkScript(text, 0, ctx);
  }
  return findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

/** True for files that belong to the design system itself (not its gallery). */
export function isSystemFile(file, root = MODULE_DIR) {
  const rel = relative(root, resolve(file));
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep) && !rel.startsWith(`demo${sep}`);
}

/**
 * Expand files and folders. Symbolic links are never followed. Returns
 * { files, notes }. Throws for a missing path or a named unsupported file.
 */
export function collectFiles(paths, isOwnFile = loadRules().isOwnFile) {
  const files = [];
  const notes = [];
  const visit = (path, explicit) => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) { notes.push(`skipped symbolic link ${path}`); return; }
    if (stat.isDirectory()) {
      for (const entry of readdirSync(path).sort()) {
        if (!SKIP_DIRS.has(entry) && !entry.startsWith('.')) visit(join(path, entry), false);
      }
      return;
    }
    const ext = extname(path).toLowerCase();
    if (!SUPPORTED.has(ext)) {
      if (explicit) throw new Error(`${path}: unsupported file type. Supported: ${[...SUPPORTED].join(' ')}`);
      return;
    }
    if (/\.test\.[mc]?[jt]sx?$/.test(path) || isOwnFile(path)) return;
    if (stat.size > MAX_BYTES) throw new RangeError(`${path} is larger than 2 MB; split it or exclude it.`);
    files.push(path);
  };
  for (const path of paths) visit(path, true);
  return { files, notes };
}

export function validatePaths(paths, rules = loadRules()) {
  const { files, notes } = collectFiles(paths, rules.isOwnFile);
  return { checked: files.length, findings: files.flatMap(file => validateSource(readFileSync(file, 'utf8'), file, rules)), notes };
}

export function main(argv, { log = console.log, error = console.error, cwd = process.cwd(), rules } = {}) {
  if (argv.length === 0 || argv.includes('--help')) {
    log('Usage: node validate.mjs <files or folders...>\nA conformance lint for the design system, not a security control.');
    return argv.length === 0 ? 2 : 0;
  }
  let result;
  try {
    result = validatePaths(argv.map(p => resolve(cwd, p)), rules ?? loadRules());
  } catch (cause) {
    error(`validate: ${cause.message}`);
    return 2;
  }
  for (const note of result.notes) log(`note: ${note}`);
  if (result.checked === 0) {
    error(`validate: no supported files found in ${argv.join(' ')}. Nothing was checked.`);
    return 2;
  }
  log(`Checked ${result.checked} file${result.checked === 1 ? '' : 's'}.`);
  const errors = result.findings.filter(f => f.severity === 'error');
  for (const f of result.findings) error(`${relative(cwd, f.file)}:${f.line}: ${f.severity === 'warning' ? 'warning ' : ''}${f.rule}: ${f.message}`);
  if (errors.length) {
    error(`\n${errors.length} design system problem(s). See the design system's AGENT-GUIDE.md.`);
    return 1;
  }
  log('Design system check passed.');
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
