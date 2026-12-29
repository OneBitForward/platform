// Project boundary check for the monorepo. Node built-ins only; it reads files as data and runs nothing but
// `git ls-files` (no shell) to learn which files belong to the repository.
//
//   node tools/boundaries.mjs [repo-root]
//
// Every workspace (root package.json `workspaces`) is a project with a `studio` field in its package.json:
//   { "studio": { "type": "product" | "shared", "scope": "<folder name>" } }
// Products live in products/<scope>, shared packages in packages/<scope>. EDGE_POLICY below says who may
// depend on whom. Exit 1 with one "file:line: rule: message" per finding, 2 on unusable input.
//
// Rules:
//   tag                  missing or invalid `studio` field, wrong folder for the type, duplicate name
//   layout               a file in products/ or packages/ that belongs to no project (only *.md may sit there)
//   conformance          a project without build/check/lint/test scripts, a product without README.md, a
//                        script that calls turbo directly (tools/run-tasks.mjs is the only way to run it), or
//                        a package name that is not <root scope>/<studio.scope> (see repoScope)
//   product-to-product   a product depends on or imports another product
//   shared-to-product    a shared package depends on or imports a product
//   cycle                workspace dependencies that form a cycle
//   undeclared-dependency  a project imports a workspace package that its package.json does not declare
//   case-variant         a workspace package name spelled with different upper/lower case
//   dependency-spec      a dependency that is not a registry version (exact; peer ranges) or "*" for a workspace:
//                        paths, file:, link:, workspace:, git, URLs, aliases, tags; project overrides/bundles
//   deep-import          an import of another project's subpath that its package.json `exports` does not make
//                        public (Node's resolution: exact key, best pattern, conditions, null targets)
//   outside-project      a relative or file: path that leaves the project: JS imports, declare module, CSS
//                        @import/url()/image-set()/image()/cross-fade()/src(), markup URL attributes and
//                        style, new URL(..., import.meta.url), workers, worklets, importScripts(),
//                        serviceWorker.register(), import.meta.glob(), /// <reference path>
//   absolute-path        a site-root path; only /ds/<file> in a prototype (products/<name>/prototype/)
//   markup               HTML/SVG outside the strict subset: unquoted values, SVG elements not in SVG_ELEMENTS,
//                        < in text-only content or comments, <base>, <meta http-equiv>, srcdoc, <iframe>,
//                        <object>, <embed>, odd comments, doctypes, CDATA (see markupSpecifiers)
//   markup-url           a URL or style attribute with &, a backslash, a tab, a newline or a control character
//   inline-script        an inline script body, a script without src, an on* attribute, a javascript:/data:/
//                        vbscript:/blob: URL, speculation rules, SVG <script>/<foreignObject>/href animation
//   importmap            a <script type="importmap">: it remaps imports where this check cannot see
//   html-sink            innerHTML, outerHTML, insertAdjacentHTML, document.write, srcdoc and friends in scripts
//   non-literal-import   import(), require(), require.resolve(), import.meta.resolve(), import.meta.glob(), workers,
//                        or importScripts() with a computed argument; any specifier with a character outside
//                        A-Za-z0-9._-/@#?=+, (see specifierCharProblem); CSS paths outside the exact url(),
//                        @import and file-function grammar (concatenation, variables, interpolation)
//   unsafe-loader        createRequire, require used as a value, module[...], arguments[n](), eval(), Function(),
//                        _load, getBuiltinModule, process.dlopen/binding, node:module
//   stack                a stylesheet preprocessor dependency (sass, sass-embedded, less, stylus, ...), or markup
//                        that marks preprocessor source (<style lang>, type="text/less", rel="stylesheet/less");
//                        CSS Modules syntax (composes, @value, :import, :export)
//   url-import           a JS import of an http:, https:, data: or blob: URL
//   unknown-import-map   a #specifier that is not in the project's package.json `imports`
//   package-entry        an exports/imports/main/module/browser/types/bin target outside the project
//   tsconfig             a ts/jsconfig (or a file it extends) that maps paths, sets baseUrl/rootDirs/outDir/
//                        include/references outside the project, extends into another project, or cannot be
//                        parsed; a root config may not map paths or extend or reference into any project
//   turbo-config         a turbo.json/turbo.jsonc or package.json `turbo` key that could leak or poison the cache:
//                        remote cache, env pass-through, inputs/outputs outside the project, inputs that
//                        exclude everything, a cached `check`, unknown keys, a project config that changes
//                        build/check/lint/test beyond adding outputs; a committed .turbo/ folder, a root
//                        turbo.lock, a microfrontends.json
//   file-type            a file type this check does not read and does not know to be inert (.vue, .svelte,
//                        .astro, .mdx, .wasm, .map, ...; README.vue too): extend the check before using it;
//                        preprocessor sources (.scss, .sass, .less, .styl, .pcss): the platform is plain CSS;
//                        *.module.css; build-tool configs in a project (vite.config.*, .postcssrc, .babelrc, ...)
//   symlink              a symbolic link inside a project, or a project folder that is a link
//   input                a file too large, too many files, too deep a tree, or a tag, value or statement longer
//                        than its bound: it cannot be checked, so it fails
//
// Which files: in a git checkout, the files git lists (tracked, plus untracked files that are not ignored),
// so tracked files in node_modules/, coverage/ or .turbo/ are read and ignored build output is not. Outside a
// git checkout (tests), every file below products/ and packages/.
//
// The scan is linear in the size of the input: a hand-written tokenizer, and bounded regular-expression
// backstops that catch literal specifiers a mis-parse could hide. See docs/monorepo.md for the limits.

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Who may depend on whom, by `studio.type`. Anything not listed is refused. */
export const EDGE_POLICY = Object.freeze({
  product: Object.freeze(['shared']),
  shared: Object.freeze(['shared']),
});
export const REQUIRED_SCRIPTS = Object.freeze(['build', 'check', 'lint', 'test']);
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 50_000;
export const MAX_DEPTH = 40;
export const SCRIPT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts']);
export const STYLE_EXT = new Set(['.css']);
// The platform is plain CSS. Preprocessor sources are refused (`file-type`): adding one needs an architecture
// decision and an extension of this check reviewed by the security gate.
export const PREPROCESSOR_EXT = new Set(['.scss', '.sass', '.less', '.styl', '.stylus', '.pcss', '.postcss']);
export const PREPROCESSOR_PACKAGES = new Set(['sass', 'sass-embedded', 'node-sass', 'dart-sass', 'less', 'stylus', 'postcss-scss', 'postcss-sass',
  'postcss-less', 'postcss-styl', 'sass-loader', 'less-loader', 'stylus-loader']);
// Build-tool configuration: it resolves imports, aliases and plugins the check does not model.
const BUILD_CONFIG = /^(?:(?:vite|vitest|postcss|rollup|esbuild|webpack|babel|svelte|tailwind|lightningcss)\.config\..*|\.postcssrc.*|\.babelrc.*|\.browserslistrc|browserslist|\.lightningcssrc.*)$/i;
const BUILD_CONFIG_KEYS = ['postcss', 'browserslist', 'babel'];
const PREPROCESSOR_MESSAGE = 'stylesheet preprocessors are not part of the stack; write plain CSS with @layer and custom properties';
// Tasks every project has; a project turbo.json may only add outputs to them, never change the root task graph.
const STANDARD_TASKS = new Set(['build', 'check', 'lint', 'test']);
export const MARKUP_EXT = new Set(['.html', '.htm', '.svg']);
// Files that cannot import anything. Everything else that is not scanned fails (`file-type`).
export const INERT_EXT = new Set(['.json', '.md', '.txt', '.woff', '.woff2', '.ttf', '.otf', '.eot', '.png', '.jpg', '.jpeg', '.gif',
  '.webp', '.avif', '.ico', '.bmp', '.yml', '.yaml', '.csv', '.pdf', '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.lock']);
// Inert by name, only when the name has no extension (README.vue is a Vue file).
export const INERT_NAMES = new Set(['LICENSE', 'LICENCE', 'NOTICE', 'README', 'CHANGELOG', '.gitkeep', '.gitignore', '.gitattributes', '.npmignore', '.editorconfig']);
/** Whether a file the check does not read is known to be inert. */
export function isInertFile(name) {
  const ext = extname(name).toLowerCase();
  return ext ? INERT_EXT.has(ext) : INERT_NAMES.has(name);
}
export const MAX_CYCLES = 20;
export const MAX_FILE_PROBLEMS = 50;
const TYPES = new Set(Object.keys(EDGE_POLICY));
const TYPE_FOLDER = { product: 'products', shared: 'packages' };
const SCOPE_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const CONFIG_RE = /^[tj]sconfig(?:\.[\w.-]+)?\.json$/;
const TURBO_RE = /^turbo\.jsonc?$/;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const ENTRY_FIELDS = ['exports', 'main', 'module', 'browser', 'types', 'typings', 'bin', 'typesVersions'];
// Properties and functions that turn strings into HTML at run time.
const HTML_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'createContextualFragment', 'parseFromString']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const PROTOTYPE_DS = /^\/ds\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

const toPosix = p => p.split(sep).join('/');

/** Whether `target` is `dir` or inside it. Only a real `..` segment leaves: `..assets/` is a folder name. */
export function within(dir, target) {
  const rel = relative(dir, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

// ---------------------------------------------------------------------------------------------------------
// Tokenizer

/** Index of `}` within `max` characters from `start`, or -1. Bounded, so escapes never rescan the input. */
function braceEnd(src, start, max = 10) {
  const end = Math.min(src.length, start + max);
  for (let j = start; j < end; j++) if (src[j] === '}') return j;
  return -1;
}

/**
 * Splits JavaScript or TypeScript into identifier, string, template, number and punctuation tokens, skipping
 * comments and regular-expression literals. Linear: every character is visited a bounded number of times.
 * Strings and regular expressions end at a newline, so a mis-parse never spreads past one line (templates are
 * the exception, as in the language). Identifier escapes (\u0072) are decoded, so `requir\u0065` is `require`.
 */
export function tokenize(src) {
  const tokens = [];
  const braceStack = []; // brace depth at which each open template `${` resumes the template
  let depth = 0;
  let line = 1;
  let i = 0;
  const n = src.length;
  const regexAllowed = () => {
    const p = tokens[tokens.length - 1];
    if (!p) return true;
    if (p.t === 'id') return REGEX_AFTER_WORD.has(p.v);
    if (p.t === 'punc') return !(p.v === ')' || p.v === ']' || p.v === '}');
    return false;
  };
  // Reads template characters from i (just after ` or a closing }) to the closing backtick or the next ${.
  const readTemplate = () => {
    let text = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { text += src.slice(i, i + 2); if (src[i + 1] === '\n') line++; i += 2; continue; }
      if (c === '`') { i++; return { text, open: false }; }
      if (c === '$' && src[i + 1] === '{') { i += 2; return { text, open: true }; }
      if (c === '\n') line++;
      text += c;
      i++;
    }
    return { text, open: false };
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\uFEFF' || c === '\u00A0') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const start = line;
      let v = '';
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n) {
          if (src[i + 1] === '\n') { line++; i += 2; continue; }
          const { ch, len } = stringEscape(src, i);
          v += ch;
          i += len;
          continue;
        }
        v += src[i];
        i++;
      }
      if (src[i] === c) i++;
      tokens.push({ t: 'str', v, line: start });
      continue;
    }
    if (c === '`') {
      const start = line;
      i++;
      const part = readTemplate();
      tokens.push({ t: 'tpl', v: part.text, line: start, dynamic: part.open });
      if (part.open) braceStack.push(depth);
      continue;
    }
    if (c === '}' && braceStack.length && braceStack[braceStack.length - 1] === depth) {
      // End of a ${...} expression: continue the template.
      braceStack.pop();
      i++;
      const part = readTemplate();
      tokens.push({ t: 'tpl-tail', v: part.text, line });
      if (part.open) braceStack.push(depth);
      continue;
    }
    if (isIdentStart(c, src, i)) {
      const start = line;
      let v = '';
      while (i < n && isIdentPart(src[i], src, i)) {
        if (src[i] === '\\') {
          const { ch, len } = identEscape(src, i);
          v += ch;
          i += len;
        } else {
          v += src[i];
          i++;
        }
      }
      tokens.push({ t: 'id', v, line: start });
      continue;
    }
    if (c >= '0' && c <= '9') {
      while (i < n && /[\w.]/.test(src[i])) i++;
      tokens.push({ t: 'num', v: '0', line });
      continue;
    }
    if (c === '/' && regexAllowed()) {
      // Regular-expression literal: up to an unescaped / outside a class, never past a newline.
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      if (j < n && src[j] === '/') {
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        tokens.push({ t: 'regex', v: '', line });
        i = j;
        continue;
      }
      // Not a regular expression after all: a lone slash.
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    tokens.push({ t: 'punc', v: c, line });
    i++;
  }
  return tokens;
}

function isIdentStart(c, src, i) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$' || c > '\u007f' || (c === '\\' && src[i + 1] === 'u');
}
function isIdentPart(c, src, i) {
  return isIdentStart(c, src, i) || (c >= '0' && c <= '9');
}
function codePoint(hex) {
  if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) return null;
  const code = Number.parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : null;
}
/** \uXXXX or \u{X...} in an identifier. An invalid escape yields a lone backslash (one character consumed). */
function identEscape(src, i) {
  if (src[i + 2] === '{') {
    const end = braceEnd(src, i + 3);
    const ch = end > 0 ? codePoint(src.slice(i + 3, end)) : null;
    return ch === null ? { ch: '\\', len: 1 } : { ch, len: end - i + 1 };
  }
  const ch = /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6)) ? codePoint(src.slice(i + 2, i + 6)) : null;
  return ch === null ? { ch: '\\', len: 1 } : { ch, len: 6 };
}
/** One escape in a string literal: returns the character it stands for and the characters it takes. */
function stringEscape(src, i) {
  const e = src[i + 1];
  if (e === 'u' && src[i + 2] === '{') {
    const end = braceEnd(src, i + 3);
    const ch = end > 0 ? codePoint(src.slice(i + 3, end)) : null;
    return ch === null ? { ch: '', len: 2 } : { ch, len: end - i + 1 };
  }
  if (e === 'u') return { ch: codePoint(src.slice(i + 2, i + 6)) ?? '', len: 6 };
  if (e === 'x') return { ch: codePoint(src.slice(i + 2, i + 4)) ?? '', len: 4 };
  return { ch: { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[e] ?? e, len: 2 };
}

// ---------------------------------------------------------------------------------------------------------
// Specifier extraction

class SpecList {
  constructor() { this.list = []; this.seen = new Set(); }
  add(spec, line, kind) {
    const key = `${kind}\0${spec}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ spec, line, kind });
  }
}

function lineStarts(src) {
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}
function lineOf(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * Finds module specifiers in a script. Returns { specs: [{ spec, line, kind }], problems: [{ line, rule, message }] }.
 * kind: 'import' (module specifier), 'url' (new URL(spec, import.meta.url)), 'asset' (new Worker('...')),
 * 'glob' (import.meta.glob pattern), 'reference' (/// <reference path>).
 */
export function scriptSpecifiers(src) {
  const tokens = tokenize(src);
  const specs = new SpecList();
  const problems = [];
  const at = k => tokens[k] || { t: 'eof', v: '' };
  const literal = tok => (tok.t === 'str' || (tok.t === 'tpl' && !tok.dynamic) ? tok.v : null);
  const isPunc = (tok, v) => tok.t === 'punc' && tok.v === v;
  // Reads the first call argument at index k (just after the opening parenthesis).
  const firstArg = k => {
    const v = literal(at(k));
    const next = at(k + 1);
    return v !== null && (isPunc(next, ')') || isPunc(next, ',')) ? v : null;
  };
  const loader = (line, message) => problems.push({ line, rule: 'unsafe-loader', message });
  const computed = (line, what) => problems.push({ line, rule: 'non-literal-import', message: `${what} with a computed argument cannot be checked` });
  const member = j => at(j).t === 'id' || isPunc(at(j), ')') || isPunc(at(j), ']'); // an expression before [
  // new URL(<literal>, import.meta.url) with the URL token at j: the literal is resolved against this file.
  const urlOnMeta = j => literal(at(j + 2)) !== null && isPunc(at(j + 3), ',') && at(j + 4).v === 'import' && isPunc(at(j + 5), '.') && at(j + 6).v === 'meta'
    && isPunc(at(j + 7), '.') && at(j + 8).v === 'url' && isPunc(at(j + 9), ')');
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t === 'str' && HTML_SINKS.has(tok.v) && isPunc(at(k - 1), '[') && member(k - 2) && isPunc(at(k + 1), ']')) {
      problems.push({ line: tok.line, rule: 'html-sink', message: `[${JSON.stringify(tok.v)}]: HTML built from strings cannot be checked; create elements with document.createElement and textContent` });
    }
    if (tok.t !== 'id') continue;
    const prev = at(k - 1);
    const next = at(k + 1);
    const afterDot = isPunc(prev, '.');
    if (tok.v === 'from' && next.t === 'str') {
      specs.add(next.v, next.line, 'import');
    } else if (tok.v === 'import' && !afterDot) {
      if (next.t === 'str') specs.add(next.v, next.line, 'import');
      else if (isPunc(next, '(')) {
        const v = firstArg(k + 2);
        if (v === null) computed(tok.line, 'import()');
        else specs.add(v, tok.line, 'import');
      } else if (isPunc(next, '.') && at(k + 2).v === 'meta' && isPunc(at(k + 3), '[')) {
        problems.push({ line: tok.line, rule: 'non-literal-import', message: 'computed access on import.meta (import.meta[...]) can reach resolve and glob; call import.meta.resolve("...") with a literal' });
      } else if (isPunc(next, '.') && at(k + 2).v === 'meta' && isPunc(at(k + 3), '.') && isPunc(at(k + 5), '(')) {
        const fn = at(k + 4).v;
        if (fn === 'resolve') {
          const v = firstArg(k + 6);
          if (v === null) computed(tok.line, 'import.meta.resolve()');
          else specs.add(v, tok.line, 'import');
        } else if (fn === 'glob' || fn === 'globEager') {
          // A literal pattern, or a list of literal patterns, is checked as a path; anything else fails.
          const patterns = [];
          let j = k + 6;
          const array = isPunc(at(j), '[');
          if (array) j++;
          while (literal(at(j)) !== null) {
            patterns.push(literal(at(j)));
            j++;
            if (array && isPunc(at(j), ',')) j++;
            if (!array) break;
          }
          if (array && !isPunc(at(j), ']')) patterns.length = 0;
          if (!patterns.length) computed(tok.line, `import.meta.${fn}()`);
          for (const p of patterns) specs.add(p, tok.line, 'glob');
        }
      }
    } else if (tok.v === 'require') {
      if (isPunc(next, '(')) {
        const v = firstArg(k + 2);
        if (v === null) computed(tok.line, 'require()');
        else specs.add(v, tok.line, 'require');
      } else if (isPunc(next, '.') && at(k + 2).v === 'resolve' && isPunc(at(k + 3), '(')) {
        const v = firstArg(k + 4);
        if (v === null) computed(tok.line, 'require.resolve()');
        else specs.add(v, tok.line, 'require');
      } else if (!afterDot && !isPunc(next, ':')) {
        loader(tok.line, 'require used as a value; call require("...") with a literal instead');
      }
    } else if (tok.v === 'createRequire') {
      loader(tok.line, 'createRequire makes imports that cannot be checked');
    } else if (tok.v === '_load') {
      loader(tok.line, 'Module._load makes imports that cannot be checked');
    } else if (tok.v === 'getBuiltinModule') {
      loader(tok.line, 'process.getBuiltinModule can reach node:module and make imports that cannot be checked');
    } else if (tok.v === 'eval' && !afterDot && isPunc(next, '(')) {
      loader(tok.line, 'eval() can import anything; it cannot be checked');
    } else if (tok.v === 'Function' && !afterDot && (isPunc(next, '(') || (prev.t === 'id' && prev.v === 'new'))) {
      loader(tok.line, 'Function() can import anything; it cannot be checked');
    } else if (tok.v === 'URL' && prev.t === 'id' && prev.v === 'new' && isPunc(next, '(')) {
      const v = literal(at(k + 2));
      if (urlOnMeta(k)) specs.add(v, tok.line, 'url');
      else if (v !== null && /(?:^|[\\/])\.\.(?:[\\/?#]|$)/.test(v)) {
        // Against any other base (location.href, document.baseURI, a variable) a .. path cannot be checked.
        problems.push({ line: tok.line, rule: 'non-literal-import', message: `new URL(${JSON.stringify(v.slice(0, 40))}, ...): a .. path is checked only against import.meta.url` });
      }
    } else if (((tok.v === 'Worker' || tok.v === 'SharedWorker') && prev.t === 'id' && prev.v === 'new' && isPunc(next, '('))
      || (tok.v === 'addModule' && afterDot && isPunc(next, '('))
      || (tok.v === 'register' && afterDot && at(k - 2).v === 'serviceWorker' && isPunc(next, '('))) {
      // Scripts loaded by URL: workers, worklets, service workers. new URL('...', import.meta.url) as the
      // argument is checked by the URL branch.
      const v = literal(at(k + 2));
      // new URL(literal, base) as the argument: checked (by the URL branch) only when the base is import.meta.url.
      const viaUrl = at(k + 2).v === 'new' && at(k + 3).v === 'URL' && isPunc(at(k + 4), '(') && urlOnMeta(k + 3);
      if (v !== null) specs.add(v, tok.line, 'asset');
      else if (!viaUrl) computed(tok.line, `${tok.v}()`);
    } else if (tok.v === 'importScripts' && isPunc(next, '(')) {
      // importScripts('a.js', 'b.js'): every argument must be a literal.
      let ok = false;
      for (let j = k + 2; j < k + 130 && literal(at(j)) !== null; j += 2) {
        specs.add(literal(at(j)), tok.line, 'asset');
        if (isPunc(at(j + 1), ')')) { ok = true; break; }
        if (!isPunc(at(j + 1), ',')) break;
      }
      if (!ok) computed(tok.line, 'importScripts()');
    } else if (tok.v === 'declare' && at(k + 1).v === 'module' && at(k + 2).t === 'str') {
      // TypeScript `declare module '...'`: an augmentation of that module.
      specs.add(at(k + 2).v, tok.line, 'import');
    } else if ((tok.v === 'dlopen' || tok.v === 'binding' || tok.v === '_linkedBinding') && afterDot && at(k - 2).v === 'process') {
      loader(tok.line, `process.${tok.v} loads native code that cannot be checked`);
    } else if (tok.v === 'module' && !afterDot && (isPunc(next, '[') || (isPunc(next, '.') && at(k + 2).v === 'constructor'))) {
      loader(tok.line, 'computed access on module (module[...], module.constructor) can reach require; use require("...") with a literal');
    } else if (tok.v === 'arguments' && !afterDot && isPunc(next, '[')) {
      let j = k + 2;
      while (j < k + 10 && !isPunc(at(j), ']')) j++;
      if (isPunc(at(j), ']') && isPunc(at(j + 1), '(')) loader(tok.line, 'calling arguments[n] can call the module wrapper\'s require; use rest parameters');
    } else if (HTML_SINKS.has(tok.v) || (afterDot && (tok.v === 'write' || tok.v === 'writeln') && at(k - 2).v === 'document') || (tok.v === 'document' && !afterDot && isPunc(next, '['))) {
      problems.push({ line: tok.line, rule: 'html-sink', message: `${tok.v}: HTML built from strings cannot be checked; create elements with document.createElement and textContent, or use a <template> in a markup file` });
    }
  }
  // Backstops for literal specifiers a mis-parse could hide. Bounded repetitions keep them linear.
  const lines = lineStarts(src);
  const backstops = [
    [/(?<![@\w$])(?:import|require)\s{0,64}\(\s{0,64}(['"`])([^'"`\n]{0,512})\1/g, 'import'],
    [/\bfrom\s{0,64}(['"])([^'"\n]{0,512})\1/g, 'import'],
    [/(?<![@.\w$])import\s{0,64}(['"])([^'"\n]{0,512})\1/g, 'import'],
  ];
  for (const [re, kind] of backstops) {
    for (const m of src.matchAll(re)) {
      if (m[1] === '`' && m[2].includes('${')) continue;
      specs.add(m[2], lineOf(lines, m.index), kind);
    }
  }
  // TypeScript triple-slash references and JSDoc imports live in comments, which the tokenizer skips. Every
  // /// <reference> line must be readable: path, types or lib with a quoted value; anything else fails.
  for (const m of src.matchAll(/^[ \t]*\/\/\/[ \t]*<reference\b([^\n]*)/gm)) {
    const attr = /^[ \t]+(path|types|lib|no-default-lib)[ \t]*=[ \t]*(["'])([^"'\n]*)\2/.exec(m[1]);
    if (!attr) { problems.push({ line: lineOf(lines, m.index), rule: 'non-literal-import', message: '/// <reference> must be path="...", types="..." or lib="..."' }); continue; }
    if (attr[1] === 'path') specs.add(/^[./]/.test(attr[3]) ? attr[3] : `./${attr[3]}`, lineOf(lines, m.index), 'import');
    else if (attr[1] === 'types') specs.add(attr[3], lineOf(lines, m.index), 'import');
  }
  return { specs: specs.list, problems };
}

/** Undoes CSS escapes: \HH... (1 to 6 hex digits and one optional space) and \c. Linear. */
export function decodeCssEscapes(s) {
  if (!s.includes('\\')) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') { out += s[i]; continue; }
    let j = i + 1;
    while (j < s.length && j - i <= 6 && /[0-9a-fA-F]/.test(s[j])) j++;
    if (j > i + 1) {
      out += codePoint(s.slice(i + 1, j)) ?? '\uFFFD';
      if (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++;
      i = j - 1;
    } else if (s[i + 1] === '\n') {
      i++;
    } else if (i + 1 < s.length) {
      out += s[i + 1];
      i++;
    }
  }
  return out;
}

/** Removes CSS block comments outside strings, keeping newlines so lines still match. Linear. */
function stripCssComments(s) {
  if (!s.includes('/*')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      const stop = end < 0 ? s.length : end + 2;
      out += ' ' + s.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export const CSS_STATEMENT_MAX = 4096;
// CSS functions whose arguments are files.
const CSS_FILE_FUNCS = /(?<![\w-])(-webkit-image-set|image-set|image|cross-fade|src)\(/gi;
const CSS_SPACE = /[ \t\n\r\f]/;
// The characters of a plain (unquoted) url() argument. No quotes, parentheses, backslashes, $ @ { } (variables
// and interpolation), + (concatenation) or * (comments) can appear.
const URL_TOKEN = /[A-Za-z0-9._~:/?#%=&,;\-[\]]/;
const CSS_NUMBER = /(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:x|dppx|dpi|dpcm|%)?(?![\w.%-])/iy;
const CSS_MODULES = /(?<![\w-])composes[ \t\n\r\f]*:|@value(?![\w-])|:import[ \t\n\r\f]*\(|:export(?![\w-])/gi;
// A preprocessor construct ($variable, #{...} or @{...} interpolation): not plain CSS, and not checkable.
const COMPUTED = /^\$|#\{|@\{|var\(/i;

/**
 * Plain CSS references: @import (a string or url(), then layer/supports/media), url(), and the arguments of
 * image-set(), -webkit-image-set(), image(), cross-fade() and src(), each in an exact grammar. Escapes are
 * undone and comments removed; the raw and the cleaned text are both read. Every scan is bounded and a
 * statement longer than the bound is a problem (`input`), never a skip. Preprocessor syntax fails
 * (`non-literal-import`): .scss, .sass and .less files are refused before they get here (`file-type`).
 * Returns { specs: [{ spec, line, kind: 'style' | 'asset' }], problems }.
 */
export function styleSpecifiers(src) {
  const specs = new SpecList();
  const problems = [];
  const lines = lineStarts(src);
  const decoded = decodeCssEscapes(src);
  const texts = [...new Set([src, decoded, stripCssComments(decoded)])];
  const lineAt = index => lineOf(lines, Math.min(index, src.length - 1));
  const bound = (index, what) => problems.push({ line: lineAt(index), rule: 'input', message: `${what} is unterminated or longer than ${CSS_STATEMENT_MAX} characters; it cannot be checked` });
  const notLiteral = (index, what) => problems.push({ line: lineAt(index), rule: 'non-literal-import',
    message: `${what}: write each path as one quoted string or plain url(); concatenation, function calls, variables, interpolation and comments cannot be checked` });
  // A path built from a variable, interpolation or var() cannot be checked. Returns whether it was.
  const computedArg = (value, index, what) => {
    if (!COMPUTED.test(value)) return false;
    problems.push({ line: lineAt(index), rule: 'non-literal-import', message: `${what}(${value.slice(0, 40)}): a variable, interpolation or var() cannot be checked; write the path` });
    return true;
  };
  for (const text of texts) {
    // CSS Modules (composes, @value, :import, :export) load other files in ways this check does not model.
    for (const m of text.matchAll(CSS_MODULES)) {
      problems.push({ line: lineAt(m.index), rule: 'stack', message: `${m[0].replace(/\s+/g, '').slice(0, 20)}: CSS Modules are not part of the stack; write plain CSS` });
    }
    // Reads a quoted string at text[j] (same line, bounded). Returns { value, end } or null.
    const readString = j => {
      const q = text[j];
      const stop = Math.min(text.length, j + 1 + CSS_STATEMENT_MAX);
      let k = j + 1;
      while (k < stop && text[k] !== q && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1;
      return text[k] === q ? { value: text.slice(j + 1, k), end: k + 1 } : null;
    };
    const skipSpace = (j, stop) => { while (j < stop && CSS_SPACE.test(text[j])) j++; return j; };
    // url( + optional whitespace + one quoted string or one plain URL token + optional whitespace + ).
    // j: just after "url(". Returns { value, end }, { bad: index } (anything else: +, a function, a variable,
    // a comment) or { bound: true } (unterminated or past the bound).
    const readUrl = (j, stop) => {
      j = skipSpace(j, stop);
      let value;
      if (text[j] === '"' || text[j] === "'") {
        const s = readString(j);
        if (!s) return { bound: true };
        value = s.value;
        j = s.end;
      } else {
        const start = j;
        while (j < stop && URL_TOKEN.test(text[j])) j++;
        value = text.slice(start, j);
      }
      j = skipSpace(j, stop);
      if (j >= stop) return { bound: true };
      return text[j] === ')' ? { value, end: j + 1 } : { bad: j };
    };
    // Each loop skips matches inside text it has already read, so every character is read a bounded number of
    // times, and stops at the first statement that hits the bound (the file has failed).
    let done = 0;
    for (const m of text.matchAll(/@import(?![\w-])/gi)) {
      // @import "x.css" or url(x.css), then layer / supports() / media up to ; (or the end of the block).
      if (m.index < done) continue;
      let j = m.index + m[0].length;
      const stop = Math.min(text.length, j + CSS_STATEMENT_MAX);
      j = skipSpace(j, stop);
      if (j >= stop && stop < text.length) { bound(m.index, '@import statement'); break; }
      let target = null;
      if (text[j] === '"' || text[j] === "'") {
        const s = readString(j);
        if (!s) { bound(m.index, '@import statement'); break; }
        target = s.value;
        j = s.end;
      } else if (/^url\(/i.test(text.slice(j, j + 4))) {
        const r = readUrl(j + 4, stop);
        if (r.bound) { bound(m.index, '@import statement'); break; }
        if (r.bad !== undefined) { notLiteral(m.index, '@import url()'); done = r.bad; continue; }
        target = r.value;
        j = r.end;
      } else {
        notLiteral(m.index, '@import');
        done = j;
        continue;
      }
      const restStart = j;
      while (j < stop && text[j] !== ';' && text[j] !== '{' && text[j] !== '}') j++;
      if (j >= stop && stop < text.length) { bound(m.index, '@import statement'); break; }
      done = j;
      // After the one target: layer, supports() and media only. No second string (a comma list is not CSS).
      if (/[$"']|#\{|@\{/.test(text.slice(restStart, j + 1))) { notLiteral(m.index, '@import'); continue; }
      if (!computedArg(target, m.index, '@import')) specs.add(target, lineAt(m.index), 'style');
    }
    done = 0;
    for (const m of text.matchAll(/(?<![\w-])url\(/gi)) {
      if (m.index < done) continue;
      const j = m.index + m[0].length;
      const r = readUrl(j, Math.min(text.length, j + CSS_STATEMENT_MAX));
      if (r.bound) { bound(m.index, 'url()'); break; }
      if (r.bad !== undefined) { notLiteral(m.index, 'url()'); done = r.bad; continue; }
      done = r.end;
      if (r.value && !computedArg(r.value, m.index, 'url')) specs.add(r.value, lineAt(m.index), 'asset');
    }
    done = 0;
    for (const m of text.matchAll(CSS_FILE_FUNCS)) {
      // Every argument, in an exact grammar: quoted strings (each one a path), numbers and 1x / 2dppx / 50%
      // descriptors, type("...") / format("..."), nested url(...), whitespace and commas. Nothing else.
      if (m.index < done) continue;
      const fn = m[1].toLowerCase();
      let j = m.index + m[0].length;
      const stop = Math.min(text.length, j + CSS_STATEMENT_MAX);
      const paths = [];
      let state = 'bound';
      while (true) {
        while (j < stop && (CSS_SPACE.test(text[j]) || text[j] === ',')) j++;
        if (j >= stop) break;
        const c = text[j];
        if (c === ')') { state = 'ok'; j++; break; }
        if (c === '"' || c === "'") {
          const s = readString(j);
          if (!s) break;
          paths.push(s.value);
          j = s.end;
          continue;
        }
        CSS_NUMBER.lastIndex = j;
        const num = CSS_NUMBER.exec(text);
        if (num) { j += num[0].length; continue; }
        const head = /^(?:(type|format)|url)\(/i.exec(text.slice(j, j + 8));
        if (!head) { state = 'bad'; break; }
        j += head[0].length;
        if (head[1]) {
          // type("image/png") / format("woff2"): a quoted string, not a path.
          j = skipSpace(j, stop);
          if (j >= stop) break;
          const s = text[j] === '"' || text[j] === "'" ? readString(j) : null;
          if (!s) { state = 'bad'; break; }
          j = skipSpace(s.end, stop);
          if (text[j] !== ')') { state = j >= stop ? 'bound' : 'bad'; break; }
          j++;
          continue;
        }
        const r = readUrl(j, stop);
        if (r.bound) break;
        if (r.bad !== undefined) { state = 'bad'; j = r.bad; break; }
        if (r.value) paths.push(r.value);
        j = r.end;
      }
      done = j;
      if (state === 'bound') { bound(m.index, `${fn}()`); break; }
      if (state === 'bad') { notLiteral(m.index, `${fn}()`); continue; }
      for (const s of paths) if (!computedArg(s, m.index, fn)) specs.add(s, lineAt(m.index), 'asset');
    }
  }
  return { specs: specs.list, problems };
}

// ---------------------------------------------------------------------------------------------------------
// Markup: a strict subset of HTML and SVG. Anything outside it fails; nothing is interpreted the way a browser
// would (no character references are decoded), so there is nothing to get wrong.

export const MARKUP_LIMITS = Object.freeze({ tag: 16 * 1024, value: 8 * 1024, attributes: 256, svgDepth: 256, depth: 1024 });
// Attributes (local names, lower case) whose value the browser fetches or navigates to.
export const URL_ATTRS = new Set(['src', 'href', 'srcset', 'imagesrcset', 'action', 'formaction', 'data', 'poster', 'background', 'manifest', 'ping',
  'cite', 'longdesc', 'codebase', 'archive', 'usemap', 'lowsrc', 'dynsrc', 'icon', 'profile', 'classid', 'datasrc', 'attributionsrc']);
const SCRIPT_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript']);
const DATA_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json']);
const BANNED_ELEMENTS = new Map([
  ['base', '<base> changes how every relative URL resolves; remove it'],
  ['object', '<object> can load anything; use <img> or <video>'],
  ['embed', '<embed> can load anything; use <img> or <video>'],
  ['portal', '<portal> is not allowed'],
  ['applet', '<applet> is not allowed'],
  ['frame', '<frame> is not allowed'],
  ['frameset', '<frameset> is not allowed'],
  ['xmp', '<xmp> is not allowed; use <pre> with &lt;'],
  ['plaintext', '<plaintext> is not allowed; use <pre>'],
  ['listing', '<listing> is not allowed; use <pre>'],
  ['noembed', '<noembed> is not allowed'],
  ['noframes', '<noframes> is not allowed'],
  ['iframe', '<iframe> is not allowed; link to the page instead'],
  ['noscript', '<noscript> is not allowed; its content is parsed differently with scripting on and off'],
  ['math', '<math> is not supported by the boundary check'],
]);
const SVG_BANNED = new Map([
  ['script', 'SVG <script> is not allowed; put scripts in a .mjs file loaded by the page'],
  ['foreignobject', '<foreignObject> is not allowed; it embeds HTML the check would read as SVG'],
  ['handler', '<handler> is not allowed'],
  ['listener', '<listener> is not allowed'],
]);
// Inside <svg> (inline or an .svg file) only these elements may appear, spelled exactly so. Anything else
// fails, so the check never has to follow the browser out of SVG (an HTML tag such as <p> or <font> ends it).
export const SVG_ELEMENTS = new Set(['svg', 'g', 'defs', 'symbol', 'use', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath', 'title', 'desc', 'a', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'marker', 'image',
  'style', 'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap',
  'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode',
  'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence']);
const SVG_NAMESPACES = new Set(['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xlink']);
// Elements whose content, up to their end tag, is text: it may not contain < anywhere, in any context. (A
// non-data <script> must be empty; a JSON data block may not contain <!-- or </script.)
const TEXT_ONLY = new Set(['script', 'style', 'textarea', 'title', 'desc', 'option']);
// HTML elements that have no end tag. Every other element needs an explicit end tag (no omitted </p>, </li>,
// </td> or </option>), and /> is allowed only on these and on SVG elements inside SVG.
export const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SELECT_CHILDREN = new Set(['option', 'optgroup', 'hr']);
const UNSAFE_URL_CHARS = /[&\\\u0000-\u001f\u007f]/;
const UNSAFE_SCHEME = /^(?:javascript|data|vbscript|blob):/i;
const TAG_NAME = /^[A-Za-z][A-Za-z0-9-]*$/;
const ATTR_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/;
const isSpace = c => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
const localName = name => name.slice(name.lastIndexOf(':') + 1).toLowerCase();

/**
 * Splits a srcset value the way the HTML standard does (a URL is a run of non-whitespace; trailing commas end
 * a candidate) and returns its URLs, or null when it is outside the subset: a comma inside a URL, more than
 * one descriptor, or a descriptor other than <number>w or <number>x.
 */
export function srcsetUrls(value) {
  const urls = [];
  const n = value.length;
  let i = 0;
  while (true) {
    while (i < n && (isSpace(value[i]) || value[i] === ',')) i++;
    if (i >= n) return urls;
    let j = i;
    while (j < n && !isSpace(value[j])) j++;
    const token = value.slice(i, j);
    const url = token.replace(/,+$/, '');
    if (url.includes(',')) return null;
    urls.push(url);
    i = j;
    if (url !== token) continue; // trailing commas end the candidate
    let k = i;
    while (k < n && value[k] !== ',') k++;
    const descriptor = value.slice(i, k).trim();
    if (descriptor && !/^\d+(?:\.\d+)?[wx]$/.test(descriptor)) return null;
    i = k + 1;
  }
}

const TAG_ATTR = /([^\s"'=/>]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*("[^"]*"|'[^']*'|[^\s>]*))?/g;

/**
 * A backstop next to the markup subset: preprocessor or CSS-in-HTML source the check does not model (`stack`).
 * A <style> may carry no lang attribute (Vue/Svelte style: lang="scss") and no type other than text/css; a
 * <link> may not use rel="stylesheet/less" or a preprocessor type. Each start tag is read up to its first >
 * outside a quoted value, within the start-tag bound, so the scan is linear.
 */
export function preprocessorMarkupProblems(src) {
  const out = [];
  const lines = lineStarts(src);
  let done = 0;
  for (const m of src.matchAll(/<(style|link)(?=[\s/>])/gi)) {
    if (m.index < done) continue;
    const stop = Math.min(src.length, m.index + MARKUP_LIMITS.tag);
    let j = m.index + m[0].length;
    let quote = null;
    for (; j < stop; j++) {
      const c = src[j];
      if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break;
    }
    done = j;
    const element = m[1].toLowerCase();
    const attrs = new Map();
    for (const a of src.slice(m.index + m[0].length, j).matchAll(TAG_ATTR)) {
      attrs.set(a[1].toLowerCase(), (a[2] ?? '').replace(/^["']|["']$/g, '').trim().toLowerCase());
    }
    const type = attrs.get('type') ?? '';
    const hit = element === 'style'
      ? attrs.has('lang') || (type !== '' && type !== 'text/css')
      : /stylesheet\/|&/.test(attrs.get('rel') ?? '') || /less|s[ac]ss|styl|&/.test(type);
    if (hit) out.push({ line: lineOf(lines, m.index), rule: 'stack', message: `<${element}> marks preprocessor source (lang, type or rel): ${PREPROCESSOR_MESSAGE}` });
  }
  return out;
}

/**
 * HTML and SVG references, in a strict subset. `svg`: the whole file is SVG (an .svg file).
 *
 * Allowed: elements and attributes with double- or single-quoted values; comments; <!doctype html>; an
 * <?xml ...?> declaration at the start of an .svg file; <script src="..."></script> (classic or module, empty
 * body); JSON data blocks; <style> blocks; inline <svg>. Everything else fails with a message saying what to
 * write instead: unquoted values, character references, backslashes, tabs, newlines or control characters in
 * URL or style attributes, inline script bodies, import maps, speculation rules, on* handlers, javascript:,
 * data:, vbscript: and blob: URLs, <base>, <meta http-equiv>, srcdoc, <object>, <embed>, SVG <script> and
 * <foreignObject>, and SVG animation of href. A cap hit (tag, value, attribute count, nesting) is a problem
 * `input`; the scan stops there (the file has failed), so it is linear in the input.
 *
 * Returns { specs: [{ spec, line, kind }], problems: [{ line, rule, message }] }.
 */
export function markupSpecifiers(src, { svg = false } = {}) {
  const specs = new SpecList();
  const problems = [];
  const lines = lineStarts(src);
  const n = src.length;
  const lineAt = index => lineOf(lines, Math.min(index, Math.max(0, n - 1)));
  const fail = (index, rule, message) => problems.push({ line: lineAt(index), rule, message });
  // The open elements: { raw: the name as written, svg: inside SVG }. The markup must be well formed: every end
  // tag closes the innermost open element, so the browser's tree is the one the check walks (a stray </p> or
  // </br> cannot end an <svg> early).
  const stack = [];
  let svgDepth = 0;
  let selectDepth = 0;
  const top = () => stack[stack.length - 1];
  let i = 0;
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  if (svg && src.startsWith('<?', i)) {
    // Only <?xml version/encoding/standalone ?>; <?xml-stylesheet ...?> and every other instruction fail.
    const m = /^<\?xml(?:[\t\n\r ]+(?:version|encoding|standalone)[\t\n\r ]*=[\t\n\r ]*(?:"[\w.-]*"|'[\w.-]*'))+[\t\n\r ]*\?>/.exec(src.slice(i, i + 256));
    if (!m) { fail(i, 'markup', 'only an <?xml version="1.0" encoding="UTF-8"?> declaration is allowed (no <?xml-stylesheet?> or other instruction)'); return { specs: specs.list, problems }; }
    i += m[0].length;
  }
  if (src.includes('\0')) { fail(src.indexOf('\0'), 'markup', 'a NUL character; remove it'); return { specs: specs.list, problems }; }

  const addUrl = (name, value, index) => {
    if (UNSAFE_URL_CHARS.test(value)) {
      fail(index, 'markup-url', `${name}="${value.slice(0, 60)}": write the URL plainly, without character references (&), backslashes, tabs, newlines or control characters`);
      return;
    }
    const urls = name === 'srcset' || name === 'imagesrcset' ? srcsetUrls(value) : [value.trim()];
    if (!urls) { fail(index, 'markup-url', `${name}="${value.slice(0, 60)}": write "url 1x, url 2x" (no commas inside a URL; w or x descriptors only)`); return; }
    for (const url of urls) {
      if (UNSAFE_SCHEME.test(url)) { fail(index, 'inline-script', `${name}="${url.slice(0, 40)}": javascript:, data:, vbscript: and blob: URLs are not allowed; link to a file`); continue; }
      specs.add(url, lineAt(index), 'asset');
    }
  };
  // `attribute`: a style (or url()-bearing) attribute, where no character reference, backslash, tab, newline or
  // control character is allowed. A <style> body keeps its CSS meaning (escapes are decoded by the scanner).
  const addCss = (css, index, what, attribute) => {
    if (attribute && UNSAFE_URL_CHARS.test(css)) {
      fail(index, 'markup-url', `${what}: write CSS without character references (&), backslashes or control characters`);
      return;
    }
    const found = styleSpecifiers(css);
    const offset = lineAt(index) - 1;
    for (const s of found.specs) specs.add(s.spec, s.line + offset, s.kind === 'style' ? 'style' : 'asset');
    for (const p of found.problems) problems.push({ ...p, line: p.line + offset });
  };

  let complete = false; // the scan reached the end of the file without stopping at a problem
  while (true) {
    const lt = i < n ? src.indexOf('<', i) : -1;
    if (lt < 0) { complete = true; break; }
    const next = src[lt + 1];
    // Comments: <!-- text -->, where the text has no <, > or --. Nothing can then end or start one early.
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end < 0) { fail(lt, 'markup', 'an unterminated comment; close it with -->'); break; }
      if (/[<>]|--/.test(src.slice(lt + 4, end))) { fail(lt, 'markup', 'a comment may hold only text: no <, > or -- inside <!-- ... -->'); break; }
      i = end + 3;
      continue;
    }
    if (next === '!') {
      const m = /^<!doctype html\s*>/i.exec(src.slice(lt, lt + 64));
      if (!m || svg || stack.length) { fail(lt, 'markup', 'only <!doctype html> is allowed (no other doctype, CDATA or <!...> section)'); break; }
      i = lt + m[0].length;
      continue;
    }
    if (next === '?') { fail(lt, 'markup', '<?...?> is allowed only as the <?xml ...?> declaration at the start of an .svg file'); break; }
    if (next === '/') {
      const m = /^<\/([A-Za-z][A-Za-z0-9-]*)[\t\n\f\r ]*>/.exec(src.slice(lt, lt + 256));
      if (!m) { fail(lt, 'markup', 'an end tag must be </name> with nothing else in it (no prefix, attributes or /)'); break; }
      const open = top();
      const matches = open && (open.svg ? m[1] === open.raw : m[1].toLowerCase() === open.raw.toLowerCase());
      if (!matches) {
        const why = VOID_ELEMENTS.has(m[1].toLowerCase()) && !open?.svg ? `<${m[1].toLowerCase()}> has no end tag` : open ? `the open element is <${open.raw}>` : 'no element is open';
        fail(lt, 'markup', `</${m[1].slice(0, 40)}> does not close the innermost open element (${why}); write every end tag, in order`);
        break;
      }
      stack.pop();
      if (open.raw === 'svg' && open.svg) svgDepth--;
      if (!open.svg && open.raw.toLowerCase() === 'select') selectDepth--;
      i = lt + m[0].length;
      continue;
    }
    if (!/[A-Za-z]/.test(next ?? '')) { i = lt + 1; continue; } // text: a < that starts no tag

    // A start tag: name, then attributes with quoted values, then > or />.
    const limit = Math.min(n, lt + MARKUP_LIMITS.tag);
    let p = lt + 1;
    while (p < limit && !isSpace(src[p]) && src[p] !== '/' && src[p] !== '>') p++;
    const rawName = src.slice(lt + 1, p);
    if (!TAG_NAME.test(rawName)) { fail(lt, 'markup', `<${rawName.slice(0, 40)}: element names are letters, digits and hyphens (no prefix such as svg: or x:)`); break; }
    const name = rawName.toLowerCase();
    const attrs = new Map();
    let selfClosing = false;
    let broken = false;
    while (true) {
      while (p < limit && isSpace(src[p])) p++;
      if (p >= limit) { broken = true; fail(lt, 'input', `<${name}> start tag is unterminated or longer than ${MARKUP_LIMITS.tag} characters; it cannot be checked`); break; }
      if (src[p] === '>') { p++; break; }
      if (src[p] === '/') {
        if (src[p + 1] === '>') { selfClosing = true; p += 2; break; }
        broken = true; fail(p, 'markup', `<${name}>: a / between attributes; separate attributes with spaces`); break;
      }
      const nameStart = p;
      while (p < limit && !isSpace(src[p]) && src[p] !== '/' && src[p] !== '>' && src[p] !== '=') p++;
      const attrRaw = src.slice(nameStart, p);
      if (!ATTR_NAME.test(attrRaw)) { broken = true; fail(nameStart, 'markup', `<${name}> attribute ${JSON.stringify(attrRaw.slice(0, 40))}: write name="value" with no spaces around =`); break; }
      const attr = attrRaw.toLowerCase();
      if (attrs.has(attr)) { broken = true; fail(nameStart, 'markup', `<${name}> has ${attr} twice; keep one`); break; }
      if (attrs.size >= MARKUP_LIMITS.attributes) { broken = true; fail(lt, 'input', `<${name}> has more than ${MARKUP_LIMITS.attributes} attributes; it cannot be checked`); break; }
      let value = null;
      if (src[p] === '=') {
        const q = src[p + 1];
        if (q !== '"' && q !== "'") { broken = true; fail(p, 'markup', `<${name} ${attr}=...>: quote the value, as ${attr}="..."`); break; }
        const stop = Math.min(limit, p + 2 + MARKUP_LIMITS.value);
        let e = p + 2;
        while (e < stop && src[e] !== q) e++;
        if (e >= stop) { broken = true; fail(p, 'input', `<${name} ${attr}="...">: the value is unterminated or longer than ${MARKUP_LIMITS.value} characters; it cannot be checked`); break; }
        value = src.slice(p + 2, e);
        p = e + 1;
        if (p < n && !isSpace(src[p]) && src[p] !== '>' && src[p] !== '/') { broken = true; fail(p, 'markup', `<${name}>: put a space after ${attr}="..."`); break; }
      }
      attrs.set(attr, { raw: attrRaw, value, index: nameStart });
    }
    if (broken) break;
    i = p;
    const inSvg = svg || top()?.svg === true || name === 'svg';
    const isVoid = !inSvg && VOID_ELEMENTS.has(name);
    // HTML ignores /> on a non-void element (<style/> starts a style block that runs to </style>); in SVG an
    // empty <style/> or <script/> is the same trap one step removed.
    if (selfClosing && (inSvg ? name === 'style' || name === 'script' : !isVoid)) {
      fail(lt, 'markup', `<${rawName.slice(0, 40)}/>: /> is allowed only on void HTML elements and SVG shapes; write <${rawName.slice(0, 40)}></${rawName.slice(0, 40)}>`);
      break;
    }

    // Elements.
    if (inSvg && SVG_BANNED.has(name)) fail(lt, 'inline-script', SVG_BANNED.get(name));
    else if (inSvg && !SVG_ELEMENTS.has(rawName)) fail(lt, 'markup', `<${rawName.slice(0, 40)}> is not an allowed SVG element (allowed: ${[...SVG_ELEMENTS].slice(0, 12).join(', ')}, ...; see SVG_ELEMENTS); close the <svg> first`);
    else if (BANNED_ELEMENTS.has(name)) fail(lt, 'markup', BANNED_ELEMENTS.get(name));
    if (selectDepth && !SELECT_CHILDREN.has(name)) fail(lt, 'markup', `<${name}> inside <select>: a select may hold only <option>, <optgroup> and <hr>`);
    if (name === 'select' && !inSvg && selectDepth) fail(lt, 'markup', 'a <select> inside a <select>');
    if (name === 'meta' && attrs.has('http-equiv')) fail(lt, 'markup', '<meta http-equiv> is not allowed (refresh, CSP and cookies belong in the server configuration)');
    // Attributes.
    for (const [attr, { raw, value, index }] of attrs) {
      const local = localName(raw);
      if (local.startsWith('on')) { fail(index, 'inline-script', `${raw}: event handler attributes are not allowed; add listeners in a script file`); continue; }
      if (local === 'srcdoc') { fail(index, 'markup', 'srcdoc is not allowed; give the frame a src file'); continue; }
      if (attr === 'xml:base') { fail(index, 'markup', 'xml:base changes how URLs resolve; remove it'); continue; }
      if ((attr === 'xmlns' || attr.startsWith('xmlns:')) && (value === null || !SVG_NAMESPACES.has(value))) { fail(index, 'markup', `${raw}: only the SVG and XLink namespaces are allowed`); continue; }
      if (value === null) continue;
      if (URL_ATTRS.has(local)) addUrl(local, value, index);
      else if (local === 'style') addCss(value, index, `${raw}="..."`, true);
      else if (inSvg && /[&\\]/.test(value)) fail(index, 'markup-url', `${raw}: SVG attribute values may not contain character references (&) or backslashes`);
      else if (/url\(|image-set\(|image\(|src\(/i.test(value)) addCss(value, index, `${raw}="..."`, true);
    }
    if (selfClosing || isVoid) continue;

    // Text-only content, the same in every context: up to the end tag, no < at all.
    if (!TEXT_ONLY.has(name)) {
      if (stack.length >= MARKUP_LIMITS.depth) { fail(lt, 'input', `elements nested more than ${MARKUP_LIMITS.depth} deep; they cannot be checked`); break; }
      if (inSvg && name === 'svg') {
        if (svgDepth >= MARKUP_LIMITS.svgDepth) { fail(lt, 'input', `<svg> nested more than ${MARKUP_LIMITS.svgDepth} deep; it cannot be checked`); break; }
        svgDepth++;
      }
      if (!inSvg && name === 'select') selectDepth++;
      stack.push({ raw: rawName, svg: inSvg });
      continue;
    }
    // The end tag, found in any case; in SVG (XML is case-sensitive) it must be spelled as the start tag.
    const endRe = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
    endRe.lastIndex = p;
    const endMatch = endRe.exec(src);
    if (!endMatch) { fail(lt, 'markup', `<${name}> is never closed; add </${name}>`); break; }
    if (inSvg && !src.startsWith(`</${rawName}`, endMatch.index)) { fail(endMatch.index, 'markup', `in SVG, end tags are spelled exactly as the start tag: write </${rawName}>`); break; }
    const body = src.slice(p, endMatch.index);
    const close = /^<\/[A-Za-z]+[\t\n\f\r ]*>/.exec(src.slice(endMatch.index, endMatch.index + 256));
    if (!close) { fail(endMatch.index, 'markup', `an end tag must be </${name}> with nothing else in it`); break; }
    i = endMatch.index + close[0].length;
    const isData = name === 'script' && DATA_SCRIPT_TYPES.has((attrs.get('type')?.value ?? '').trim().toLowerCase());
    if (isData ? /<!--|<\/script/i.test(body) : body.includes('<')) {
      fail(lt, 'markup', isData ? 'a JSON data block may not contain <!-- or </script' : `<${name}> may hold only text: no < before </${name}> (write &lt; for a literal <)`);
      continue;
    }
    if (name === 'script' && !inSvg) {
      const typeAttr = attrs.get('type');
      const type = typeAttr ? (typeAttr.value ?? '').trim().toLowerCase() : '';
      const src_ = attrs.get('src');
      if (DATA_SCRIPT_TYPES.has(type)) {
        // data, not code: checked above for <!-- and </script
      } else if (type === 'importmap') {
        fail(lt, 'importmap', 'import maps remap imports where the boundary check cannot see; import by package name instead');
      } else if (type === 'speculationrules') {
        fail(lt, 'inline-script', 'speculation rules prefetch URLs the boundary check cannot see; remove them');
      } else if (!SCRIPT_TYPES.has(type)) {
        fail(lt, 'inline-script', `<script type="${type.slice(0, 40)}"> is not allowed; use a module or classic script with src, or application/json data`);
      } else if (!src_ || !src_.value || body.trim() !== '') {
        fail(lt, 'inline-script', 'inline scripts are not allowed; move the code to a .mjs file and load it with <script type="module" src="..."></script>');
      }
    } else if (name === 'style') {
      if (inSvg && body.includes('&')) fail(lt, 'markup', 'an SVG <style> may not contain character references (&)');
      else addCss(body, p, '<style>', false);
    }
  }
  if (complete && stack.length) {
    const open = top();
    fail(n, 'markup', `<${open.raw.slice(0, 40)}> is never closed (${stack.length} element${stack.length === 1 ? '' : 's'} open at the end of the file); write every end tag`);
  }
  return { specs: specs.list, problems };
}

// ---------------------------------------------------------------------------------------------------------
// Workspaces and projects

/** Expands the root package.json `workspaces` patterns into real folders (relative, posix). */
export function listWorkspaces(root) {
  const rootPkg = readJson(join(root, 'package.json'));
  const patterns = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : rootPkg.workspaces?.packages ?? [];
  if (!Array.isArray(patterns)) throw new Error('package.json: workspaces must be a list');
  const found = [];
  const problems = [];
  for (const pattern of patterns) {
    if (typeof pattern !== 'string' || !/^[A-Za-z0-9._@*/-]{1,200}$/.test(pattern) || pattern.startsWith('/') || pattern.split('/').some(s => s === '' || s === '.' || s === '..' || (s.match(/\*/g) || []).length > 1)) {
      throw new Error(`package.json: unsupported workspace pattern ${JSON.stringify(pattern)}`);
    }
    let dirs = [''];
    for (const segment of pattern.split('/')) {
      const next = [];
      for (const dir of dirs) {
        if (!segment.includes('*')) {
          next.push(dir ? `${dir}/${segment}` : segment);
          continue;
        }
        const [prefix, suffix] = segment.split('*');
        let entries = [];
        try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { continue; }
        for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
          if (e.name.length >= prefix.length + suffix.length && e.name.startsWith(prefix) && e.name.endsWith(suffix) && !e.name.startsWith('.')) {
            next.push(dir ? `${dir}/${e.name}` : e.name);
          }
        }
      }
      dirs = next;
    }
    for (const dir of dirs) {
      let st;
      try { st = lstatSync(join(root, dir)); } catch { continue; }
      if (st.isSymbolicLink()) { problems.push({ file: dir, line: 1, rule: 'symlink', message: 'a workspace folder must not be a symbolic link' }); continue; }
      if (!st.isDirectory()) continue;
      let pst;
      try { pst = lstatSync(join(root, dir, 'package.json')); } catch { continue; }
      if (pst.isSymbolicLink()) { problems.push({ file: `${dir}/package.json`, line: 1, rule: 'symlink', message: 'package.json must not be a symbolic link' }); continue; }
      if (!found.includes(dir)) found.push(dir);
    }
  }
  return { dirs: found, problems };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Loads every workspace as a project and checks its `studio` field. */
export function loadProjects(root) {
  const { dirs, problems } = listWorkspaces(root);
  const projects = [];
  const byLower = new Map();
  for (const dir of dirs) {
    const file = `${dir}/package.json`;
    let pkg;
    try { pkg = readJson(join(root, file)); } catch (e) {
      problems.push({ file, line: 1, rule: 'tag', message: `package.json cannot be read: ${e.message}` });
      continue;
    }
    const studio = pkg.studio;
    const folder = dir.split('/')[0];
    const name = typeof pkg.name === 'string' ? pkg.name : null;
    if (!name) { problems.push({ file, line: 1, rule: 'tag', message: 'package.json has no name' }); continue; }
    if (byLower.has(name.toLowerCase())) { problems.push({ file, line: 1, rule: 'tag', message: `package name ${name} is also used (in any case) by ${byLower.get(name.toLowerCase()).dir}` }); continue; }
    let ok = true;
    if (!studio || typeof studio !== 'object' || Array.isArray(studio)) {
      problems.push({ file, line: 1, rule: 'tag', message: 'package.json needs "studio": { "type": "product" | "shared", "scope": "<folder name>" }' });
      ok = false;
    } else {
      const extra = Object.keys(studio).filter(k => k !== 'type' && k !== 'scope');
      if (!TYPES.has(studio.type)) { problems.push({ file, line: 1, rule: 'tag', message: `studio.type must be "product" or "shared", not ${JSON.stringify(studio.type)}` }); ok = false; }
      if (typeof studio.scope !== 'string' || !SCOPE_RE.test(studio.scope)) { problems.push({ file, line: 1, rule: 'tag', message: 'studio.scope must be lower-case letters, digits and hyphens' }); ok = false; }
      if (extra.length) { problems.push({ file, line: 1, rule: 'tag', message: `studio has unknown keys: ${extra.join(', ')}` }); ok = false; }
      if (ok && dir !== `${TYPE_FOLDER[studio.type]}/${studio.scope}`) {
        problems.push({ file, line: 1, rule: 'tag', message: `a ${studio.type} with scope ${studio.scope} must live in ${TYPE_FOLDER[studio.type]}/${studio.scope}, not ${dir}` });
        ok = false;
      }
    }
    if (folder !== 'products' && folder !== 'packages') {
      problems.push({ file, line: 1, rule: 'tag', message: 'workspaces live in products/ or packages/' });
      ok = false;
    }
    const project = { dir, name, type: ok ? studio.type : null, scope: ok ? studio.scope : null, pkg };
    byLower.set(name.toLowerCase(), project);
    projects.push(project);
  }
  return { projects, problems };
}

// ---------------------------------------------------------------------------------------------------------
// Rules

function edgeProblem(from, to) {
  if (!from.type || !to.type || from === to) return null;
  if (EDGE_POLICY[from.type].includes(to.type)) return null;
  return from.type === 'product' && to.type === 'product'
    ? { rule: 'product-to-product', message: `product ${from.name} must not use product ${to.name}; move shared code to a package in packages/` }
    : { rule: `${from.type}-to-${to.type}`, message: `${from.type} package ${from.name} must not use ${to.type} ${to.name}` };
}

/** Splits a bare specifier into its package name and subpath ('.' or './x'). */
export function splitBare(spec) {
  const parts = spec.split('/');
  const nameLen = spec.startsWith('@') ? 2 : 1;
  if (parts.length < nameLen || parts.slice(0, nameLen).some(p => p === '') || parts[0] === '@') return null;
  const name = parts.slice(0, nameLen).join('/');
  const rest = parts.slice(nameLen);
  return { name, subpath: rest.length ? `./${rest.join('/')}` : '.' };
}

// Conditions Node's resolver uses (Node 26), and those for CSS package imports (a bare name or ~ in @import).
export const IMPORT_CONDITIONS = Object.freeze(['node', 'import', 'module-sync', 'node-addons', 'default']);
export const REQUIRE_CONDITIONS = Object.freeze(['node', 'require', 'module-sync', 'node-addons', 'default']);
export const STYLE_CONDITIONS = Object.freeze(['style', 'import', 'default']);
const INVALID_TARGET = Symbol('invalid target');
// A ".", ".." or "node_modules" segment, or an empty one (also percent-encoded): Node refuses these.
const badSegment = s => /(?:^|[\\/])(?:\.{1,2}|node_modules)?(?:[\\/]|$)/i.test(decodeSafe(s));

/**
 * Node's PACKAGE_TARGET_RESOLVE, reduced to whether a target resolves: 'ok', null (blocked by a null target),
 * or undefined (no condition matched). Throws INVALID_TARGET for a target Node would refuse.
 */
function targetResolves(target, match, conditions, isImports) {
  if (typeof target === 'string') {
    if (!target.startsWith('./')) {
      // imports may map to a package name; never to ../, / or a URL.
      if (isImports && !target.startsWith('../') && !target.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(target)) return 'ok';
      throw INVALID_TARGET;
    }
    if (badSegment(target.slice(2)) || (match !== null && badSegment(match))) throw INVALID_TARGET;
    return 'ok';
  }
  if (Array.isArray(target)) {
    if (!target.length) return null;
    let last;
    for (const item of target) {
      let r;
      try { r = targetResolves(item, match, conditions, isImports); } catch {
        last = INVALID_TARGET; // the only thing targetResolves throws
        continue;
      }
      if (r === undefined) continue;
      if (r === null) { last = null; continue; }
      return r;
    }
    if (last === undefined || last === null) return last;
    throw last;
  }
  if (target && typeof target === 'object') {
    const keys = Object.getOwnPropertyNames(target);
    if (keys.some(k => /^\d+$/.test(k))) throw INVALID_TARGET;
    for (const key of keys) {
      if (key !== 'default' && !conditions.includes(key)) continue;
      const r = targetResolves(target[key], match, conditions, isImports);
      if (r === undefined) continue;
      return r;
    }
    return undefined;
  }
  if (target === null) return null;
  throw INVALID_TARGET;
}

/** Node's PATTERN_KEY_COMPARE: longer prefix first, then the longer key. */
function patternKeyCompare(a, b) {
  const ai = a.indexOf('*');
  const bi = b.indexOf('*');
  const baseA = ai === -1 ? a.length : ai + 1;
  const baseB = bi === -1 ? b.length : bi + 1;
  if (baseA > baseB) return -1;
  if (baseB > baseA) return 1;
  if (ai === -1) return 1;
  if (bi === -1) return -1;
  if (a.length > b.length) return -1;
  if (b.length > a.length) return 1;
  return 0;
}

/**
 * Whether `key` resolves through an exports subpath map or an imports map, as Node does it: an exact key
 * (without *) wins, null or not; otherwise the best one-star pattern by PATTERN_KEY_COMPARE; the selected
 * target must resolve under `conditions` (a selected null means unavailable).
 */
function mapResolves(map, key, conditions, isImports) {
  const settle = (target, match) => {
    try { return typeof targetResolves(target, match, conditions, isImports) === 'string'; } catch { return false; }
  };
  if (Object.hasOwn(map, key) && !key.includes('*')) return settle(map[key], null);
  let best = '';
  let bestMatch = null;
  for (const k of Object.getOwnPropertyNames(map)) {
    const star = k.indexOf('*');
    if (star === -1 || !key.startsWith(k.slice(0, star))) continue;
    const trailer = k.slice(star + 1);
    if (key.length >= k.length && key.endsWith(trailer) && patternKeyCompare(best, k) === 1 && k.lastIndexOf('*') === star) {
      best = k;
      bestMatch = key.slice(star, key.length - trailer.length);
    }
  }
  return best ? settle(map[best], bestMatch) : false;
}

/**
 * Whether `subpath` ('.' or './x') of a package is public under `conditions`, following Node's
 * PACKAGE_EXPORTS_RESOLVE. Stricter than Node in one way: without `exports` only '.' is public.
 */
export function isExported(pkg, subpath, conditions = IMPORT_CONDITIONS) {
  let exp = pkg.exports;
  if (exp === undefined || exp === null) return subpath === '.';
  if (typeof exp === 'string' || Array.isArray(exp)) exp = { '.': exp };
  else if (typeof exp === 'object') {
    const sugar = Object.getOwnPropertyNames(exp).map(k => k === '' || k[0] !== '.');
    if (sugar.some(x => x !== sugar[0])) return false; // mixed "." and condition keys: Node refuses the package
    if (sugar[0]) exp = { '.': exp };
  } else return false;
  return mapResolves(exp, subpath, conditions, false);
}

/** Whether a #specifier resolves through package.json `imports` (Node's PACKAGE_IMPORTS_RESOLVE). */
export function importMapHas(pkg, spec, conditions = IMPORT_CONDITIONS) {
  const imp = pkg.imports;
  if (!imp || typeof imp !== 'object' || Array.isArray(imp) || spec === '#' || spec.endsWith('/')) return false;
  return mapResolves(imp, spec, conditions, true);
}

function stringLeaves(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLeaves(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) stringLeaves(v, out);
  return out;
}

function decodeSafe(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// One character policy for every specifier the check extracts (after the language's own decoding: CSS
// escapes, JS string escapes). Anything outside it is resolved differently by browsers, Node and build tools
// than by a plain path join: \ (a / to browsers), whitespace and controls (stripped), % (percent-encoded dot
// segments), ~ (a bundler package prefix), and every other punctuation and non-ASCII character. A : is allowed
// only as a scheme prefix the check knows; `pattern` also allows * (exports, imports, tsconfig and glob
// patterns).
const SPEC_SCHEME = /^(?:node|https?|data|blob|file|javascript|vbscript|mailto|tel):/i;
const SPEC_CHAR = /[A-Za-z0-9._\-/@#?=+,]/;
export function specifierCharProblem(spec, { pattern = false } = {}) {
  if (typeof spec !== 'string') return null;
  const scheme = SPEC_SCHEME.exec(spec);
  let rest = spec.slice(scheme?.[0].length ?? 0);
  if (pattern && rest.startsWith('!')) rest = rest.slice(1);
  // A query or fragment never needs a /: with one, a path reading (? and # as filename characters) and a URL
  // reading disagree. (A leading # is a package import or a same-document fragment.)
  const cut = rest.slice(1).search(/[?#]/);
  if (!scheme && cut >= 0 && rest.slice(cut + 1).includes('/')) {
    return { rule: 'non-literal-import', message: `${JSON.stringify(spec.slice(0, 60))}: a / after ? or # is read differently by browsers and by Node, esbuild and tsc; remove it` };
  }
  for (const c of rest) {
    if (SPEC_CHAR.test(c) || (pattern && c === '*')) continue;
    return { rule: 'non-literal-import', message: `${JSON.stringify(spec.slice(0, 60))}: specifier has characters the checker does not resolve the way browsers and build tools do (${JSON.stringify(c)}); use only letters, digits and . _ - / @ # ? = + ,` };
  }
  return null;
}

const SCHEME_PREFIX = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const isClean = segment => segment !== '' && segment !== '.' && segment !== '..';
export const MAX_SPECIFIER = 2048;

/**
 * The normal form every specifier of every kind must have, before any kind-specific rule. After one optional
 * ?query or #fragment suffix, the path's /-separated segments are: (a) relative: one leading `.`, or any number
 * of leading `..`, then clean segments only; (b) bare or package: clean segments only (the first may be
 * @scope); (c) #name: clean segments; or a site-root path (/ then clean segments). A clean segment is not
 * empty, `.` or `..`. Module specifiers (`import`, `require`) take no scheme but node: (with clean segments).
 * Scheme and protocol-relative URLs of other kinds are left to their kind's rules. `trailingSlash`: one
 * trailing / is allowed (markup links to a directory index). `pattern`: a leading ! (glob negation).
 */
export function specifierShapeProblem(spec, kind, { trailingSlash = false, pattern = false } = {}) {
  if (typeof spec !== 'string' || spec === '') return null;
  if (spec.length > MAX_SPECIFIER) return { rule: 'non-literal-import', message: `a specifier longer than ${MAX_SPECIFIER} characters cannot be checked` };
  const bad = why => ({ rule: 'non-literal-import', message: `${JSON.stringify(spec.slice(0, 60))} is not in normal form (${why}); write ./a/b, ../a/b, a/b or #a/b, with . and .. only at the start` });
  const scheme = SCHEME_PREFIX.exec(spec);
  if (scheme) {
    if (kind !== 'import' && kind !== 'require') return null;
    const name = scheme[0].toLowerCase();
    if (name === 'node:') return spec.slice(5).split('/').every(isClean) ? null : bad('node: names a built-in by clean segments');
    if (name === 'file:') return { rule: 'outside-project', message: `${spec.slice(0, 60)}: file: imports are not allowed; use a relative path inside the project or a package name` };
    return { rule: 'url-import', message: `import of ${spec.slice(0, 40)} is not allowed: a module specifier takes no scheme but node:` };
  }
  if (spec.startsWith('//')) return null;
  let path = pattern && spec.startsWith('!') ? spec.slice(1) : spec;
  const cut = path.slice(1).search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut + 1);
  if (trailingSlash && path.length > 1 && path.endsWith('/') && !path.endsWith('//')) path = path.slice(0, -1);
  let segments;
  let first = 0;
  const relative = path === '.' || path === '..' || path.startsWith('./') || path.startsWith('../') || path.startsWith('/');
  // A ? or # suffix only on a relative (or site-root) path: on a package name or a #name, bundlers drop it and
  // resolve the name (@x/b?y is a package import of @x/b), so it is refused rather than read two ways.
  if (!relative && cut >= 0) return bad('a ? or # on a package name or #name');
  if (path.startsWith('#')) {
    if (path === '#') return null;
    segments = path.slice(1).split('/');
  } else if (path.startsWith('/')) {
    segments = path.slice(1).split('/');
  } else {
    segments = path.split('/');
    if (segments[0] === '.') first = 1;
    else while (segments[first] === '..') first++;
  }
  if (segments.every((segment, i) => i < first || isClean(segment))) return null;
  return bad(segments.includes('') ? 'an empty segment: // or a trailing /' : 'a . or .. segment after the start');
}

/**
 * In scripts, no specifier of any kind may be absolute: a leading / (any count: a site-root, protocol-relative
 * or filesystem path), or a file:, blob:, javascript:, vbscript: or data: URL.
 */
function scriptAbsoluteProblem(spec, kind) {
  // (A data: import is refused as url-import by checkSpecifier.)
  if (spec.startsWith('/') || /^(?:file|blob|javascript|vbscript):/i.test(spec) || (/^data:/i.test(spec) && kind !== 'import' && kind !== 'require')) {
    return { rule: 'outside-project', message: `${spec.slice(0, 60)}: absolute paths and file:, blob:, javascript:, vbscript: and data: URLs are not allowed in scripts; use a relative path or a package name` };
  }
  return null;
}

/**
 * Whether a relative specifier stays in `dirAbs` under every reading: as a browser resolves a URL against the
 * file (query and fragment dropped), and as Node's CommonJS resolver, esbuild and tsc join it as a path (where
 * ? and # are filename characters).
 */
function resolvesWithin(dirAbs, fileAbs, spec) {
  if (!within(dirAbs, resolve(dirname(fileAbs), spec))) return false;
  const path = spec.split(/[?#]/)[0];
  if (path === '') return true;
  let target;
  try { target = fileURLToPath(new URL(path, pathToFileURL(fileAbs))); } catch { return false; }
  return within(dirAbs, target);
}

/**
 * An absolute (site-root) path. Where the site root is depends on the server, so the check cannot know what it
 * reaches: allowed only as /ds/<file> in a prototype (served with the design system dist at /ds/).
 */
function absoluteProblem(spec, inPrototype) {
  const path = decodeSafe(spec.split(/[?#]/)[0]);
  if (inPrototype) {
    return PROTOTYPE_DS.test(path) && !path.split('/').some(s => s === '.' || s === '..')
      ? null
      : { rule: 'absolute-path', message: `${spec}: a prototype may use absolute paths only as /ds/<file> (the design system dist)` };
  }
  return { rule: 'absolute-path', message: `${spec}: site-root paths are not allowed (where / is depends on the server); use a relative path` };
}

/** Checks one specifier found in `fileAbs` of `project`. Returns a problem or null. */
function checkSpecifier(ctx, project, fileAbs, { spec, kind }) {
  const projectAbs = join(ctx.root, project.dir);
  const inPrototype = project.type === 'product' && within(join(projectAbs, 'prototype'), fileAbs);
  const relativePath = s => resolvesWithin(projectAbs, fileAbs, s) ? null : { rule: 'outside-project', message: `${spec} leaves ${project.dir}; use the other package's exports` };
  if (kind === 'asset' || kind === 'style' || kind === 'glob') {
    if (kind === 'style' || kind === 'asset') {
      // Bundlers may read a bare name as a package (always for @import; as a fallback for url() and markup
      // URLs). A spec whose first segment (or @scope/name) is any workspace package name, scoped or not, is
      // checked as a package; any other @scope name must be a declared dependency. The relative reading is
      // checked below as well.
      const parts = splitBare(spec.split(/[?#]/)[0]);
      if (parts && ctx.byLower.has(parts.name.toLowerCase())) {
        const problem = checkBare(ctx, project, spec, STYLE_CONDITIONS);
        if (problem) return problem;
      } else if (parts && spec.startsWith('@') && !DEP_FIELDS.some(f => project.pkg[f] && Object.hasOwn(project.pkg[f], parts.name))) {
        return { rule: 'undeclared-dependency', message: `${spec}: bundlers read an @scope/name path as a package; declare ${parts.name} in ${project.dir}/package.json or write ./${spec}` };
      }
    }
    if (kind === 'glob') {
      const pattern = spec.replace(/^!/, '').replace(/[*?{}[\]]/g, '_');
      if (!pattern.startsWith('./') && !pattern.startsWith('../') && !pattern.startsWith('/')) {
        return { rule: 'non-literal-import', message: `import.meta.glob(${JSON.stringify(spec)}) must be a relative pattern` };
      }
      return pattern.startsWith('/') ? absoluteProblem(pattern, inPrototype) : relativePath(pattern);
    }
    if (spec.startsWith('//') || spec.startsWith('#') || spec === '') return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(spec)) return /^file:/i.test(spec) ? { rule: 'outside-project', message: `${spec}: file: URLs are not allowed` } : null;
    if (spec.startsWith('/')) return absoluteProblem(spec, inPrototype);
    return relativePath(spec);
  }
  if (kind === 'url') {
    // new URL(spec, import.meta.url), also as a worker, worklet or service-worker argument. Vite resolves a
    // spec not starting with . through its resolver, with a node_modules fallback, so a bare or @scope name
    // (or a site-root path, or a URL) would be read as a package or left to the server: only ./ and ../.
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      return { rule: 'non-literal-import', message: `new URL(${JSON.stringify(spec.slice(0, 60))}, import.meta.url): bundlers may read this as a package or a site-root path; write ./ or ../` };
    }
    return resolvesWithin(projectAbs, fileAbs, spec) ? null : { rule: 'outside-project', message: `new URL(${JSON.stringify(spec)}, import.meta.url) leaves ${project.dir}` };
  }
  if (spec === 'module' || spec === 'node:module') return { rule: 'unsafe-loader', message: `${spec} can register loaders and create require functions; imports through it cannot be checked` };
  if (spec.startsWith('node:')) return null;
  if (/^(?:https?|data|blob):/i.test(spec)) return { rule: 'url-import', message: `import of ${spec.slice(0, 40)} is not allowed` };
  if (inPrototype && spec.startsWith('/ds/')) return absoluteProblem(spec, true);
  if (/^file:/i.test(spec) || spec.startsWith('/') || /^[A-Za-z]:[\\/]/.test(spec) || spec.startsWith('\\')) {
    return { rule: 'outside-project', message: `absolute import ${spec} is not allowed; use a relative path inside the project or a package name` };
  }
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
    return resolvesWithin(projectAbs, fileAbs, spec) ? null : { rule: 'outside-project', message: `${spec} leaves ${project.dir}; import the other package by name` };
  }
  const conditions = kind === 'require' ? REQUIRE_CONDITIONS : IMPORT_CONDITIONS;
  if (spec.startsWith('#')) {
    return importMapHas(project.pkg, spec, conditions) ? null : { rule: 'unknown-import-map', message: `${spec} is not in ${project.dir}/package.json imports (or resolves to null under the ${kind} conditions)` };
  }
  return checkBare(ctx, project, spec, conditions);
}

function checkBare(ctx, project, spec, conditions = IMPORT_CONDITIONS) {
  // The name is read from the suffix-stripped specifier (bundlers drop ?query and #fragment).
  const parts = splitBare(spec.split(/[?#]/)[0]);
  if (!parts) return null;
  const target = ctx.byLower.get(parts.name.toLowerCase());
  if (!target) return null; // a registry package (the dependency policy covers those)
  if (target.name !== parts.name) return { rule: 'case-variant', message: `${parts.name} is spelled differently from the workspace package ${target.name}` };
  if (target !== project) {
    const edge = edgeProblem(project, target);
    if (edge) return edge;
    if (!DEP_FIELDS.some(f => project.pkg[f] && Object.hasOwn(project.pkg[f], parts.name))) {
      return { rule: 'undeclared-dependency', message: `${parts.name} is imported but not declared in ${project.dir}/package.json dependencies` };
    }
  }
  if (!isExported(target.pkg, parts.subpath, conditions)) {
    return { rule: 'deep-import', message: `${spec}: ${parts.subpath} is not exported by ${target.name}'s package.json (or resolves to null under these conditions)` };
  }
  return null;
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const PEER_RANGE = /^(?=[^]*\d|\*$)[0-9xX*^~<>=|. -]+$/;
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const PROJECT_ONLY_ROOT = ['overrides', 'resolutions', 'bundleDependencies', 'bundledDependencies'];

/**
 * Dependency maps of a project (or of the root package.json when `project` is null): only registry versions
 * (exact; peer ranges of digits and operators) and "*" for a workspace package. Paths, file:, link:,
 * workspace:, git, URLs, npm: aliases and tags fail. Projects may not set overrides, resolutions or bundled
 * dependencies (only the root may override, with exact versions).
 */
function dependencySpecProblems(ctx, file, pkg, project) {
  const out = [];
  const bad = message => out.push({ file, line: 1, rule: 'dependency-spec', message });
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (deps === undefined) continue;
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) { bad(`${field} must be an object`); continue; }
    for (const [name, spec] of Object.entries(deps)) {
      if (!PACKAGE_NAME.test(name)) { bad(`${field}: ${JSON.stringify(name.slice(0, 60))} is not a package name`); continue; }
      if (PREPROCESSOR_PACKAGES.has(name.toLowerCase())) { out.push({ file, line: 1, rule: 'stack', message: `${field}.${name}: ${PREPROCESSOR_MESSAGE}` }); continue; }
      const target = ctx.byLower.get(name.toLowerCase());
      if (typeof spec !== 'string') { bad(`${field}.${name} must be a version string`); continue; }
      if (target) {
        if (target.name !== name) { out.push({ file, line: 1, rule: 'case-variant', message: `${field}.${name} is spelled differently from the workspace package ${target.name}` }); continue; }
        if (project && target !== project) {
          const edge = edgeProblem(project, target);
          if (edge) out.push({ file, line: 1, ...edge });
        } else if (!project && target.type === 'product') {
          // Root tooling stays independent of products; without the dependency, a root file cannot import one.
          out.push({ file, line: 1, rule: 'root-to-product', message: `${field}.${name}: the root package.json must not depend on product ${name}; move shared code to a package in packages/` });
        }
        if (spec !== '*') bad(`${field}.${name}: "${spec.slice(0, 60)}"; a workspace dependency must be "*"`);
        continue;
      }
      const ok = field === 'peerDependencies' ? PEER_RANGE.test(spec) && !spec.includes('..') : EXACT_VERSION.test(spec);
      if (!ok) bad(`${field}.${name}: "${spec.slice(0, 60)}" is not a registry version; use an exact version${field === 'peerDependencies' ? ' or range' : ''} (paths, file:, link:, git, URLs, aliases and tags are not allowed)`);
    }
  }
  for (const field of PROJECT_ONLY_ROOT) {
    if (!Object.hasOwn(pkg, field)) continue;
    if (project || field !== 'overrides') { bad(`${field} is not allowed${project ? ' in a project; set overrides in the root package.json' : ''}`); continue; }
    for (const leaf of stringLeaves(pkg.overrides)) if (!EXACT_VERSION.test(leaf) && !/^\$[\w@/.-]+$/.test(leaf)) bad(`overrides: "${leaf.slice(0, 60)}" must be an exact version or a $reference`);
  }
  return out;
}

/** Checks package.json dependency maps, entry targets, scripts and the turbo key of one project. */
function checkPackageJson(ctx, project) {
  const out = [];
  const file = `${project.dir}/package.json`;
  const pkg = project.pkg;
  out.push(...dependencySpecProblems(ctx, file, pkg, project));
  const projectAbs = join(ctx.root, project.dir);
  for (const field of [...ENTRY_FIELDS, 'imports']) {
    for (const t of stringLeaves(pkg[field])) {
      const chars = specifierShapeProblem(t, 'path') ?? specifierCharProblem(t, { pattern: true });
      if (chars) out.push({ file, line: 1, ...chars, message: `${field}: ${chars.message}` });
    }
  }
  for (const field of ENTRY_FIELDS) {
    for (const t of stringLeaves(pkg[field])) {
      // `browser` may replace a module with a package (by name); its file targets are paths like the others.
      if (field === 'browser' && !t.startsWith('.') && !t.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(t) && !/\.[cm]?[jt]sx?$/.test(t)) {
        const problem = checkBare(ctx, project, t);
        if (problem) out.push({ file, line: 1, ...problem });
        continue;
      }
      // exports targets must start with ./ (Node requires it); main, module, types and bin may omit it.
      const shapeOk = field === 'exports' ? t.startsWith('./') : !isAbsolute(t) && !/^[a-z][a-z0-9+.-]*:/i.test(t) && !t.startsWith('\\');
      if (!shapeOk || !within(projectAbs, resolve(projectAbs, t.replace(/\*/g, '_')))) {
        out.push({ file, line: 1, rule: 'package-entry', message: `${field} target ${t} must be a relative path inside ${project.dir}` });
      }
    }
  }
  for (const t of stringLeaves(pkg.imports)) {
    if (t.startsWith('./')) {
      if (!within(projectAbs, resolve(projectAbs, t.replace(/\*/g, '_')))) out.push({ file, line: 1, rule: 'package-entry', message: `imports target ${t} leaves ${project.dir}` });
    } else if (t.startsWith('.') || t.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(t)) {
      out.push({ file, line: 1, rule: 'package-entry', message: `imports target ${t} must be a ./ path inside ${project.dir} or a package name` });
    } else {
      const problem = checkBare(ctx, project, t);
      if (problem) out.push({ file, line: 1, ...problem });
    }
  }
  for (const key of BUILD_CONFIG_KEYS) {
    if (Object.hasOwn(pkg, key)) out.push({ file, line: 1, rule: 'conformance', message: `a "${key}" key configures a build tool; build configuration lives at the repository root and is reviewed there` });
  }
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  for (const name of REQUIRED_SCRIPTS) {
    if (typeof scripts[name] !== 'string' || !scripts[name].trim()) out.push({ file, line: 1, rule: 'conformance', message: `scripts.${name} is missing; every project defines ${REQUIRED_SCRIPTS.join(', ')} (turbo skips a missing one silently)` });
  }
  out.push(...scriptTurboProblems(file, scripts));
  if (Object.hasOwn(pkg, 'turbo')) out.push({ file, line: 1, rule: 'turbo-config', message: 'a "turbo" key in package.json is not allowed; use turbo.json' });
  return out;
}

// A project script that reaches out of the project in an obvious way: .., an absolute path or ~, cd, command
// substitution or an environment variable. Scripts are programs; review is the control, this only refuses
// the plain escapes.
// Quotes and backslashes are dropped first, as the shell drops them (.\./b and .''. are ..).
const scriptEscapes = cmd => SCRIPT_ESCAPE.test(cmd.replace(/[\\'"]/g, '')) || SCRIPT_ESCAPE.test(cmd);
const SCRIPT_ESCAPE = /\.\.|(?:^|[\s=:;&|(])["']?[/~]|\bcd\s|\$|`/;

function scriptTurboProblems(file, scripts, { root = false } = {}) {
  const out = [];
  for (const [name, cmd] of Object.entries(scripts)) {
    if (typeof cmd !== 'string') continue;
    if (/\bturbo\b/i.test(cmd)) out.push({ file, line: 1, rule: 'conformance', message: `scripts.${name} mentions turbo; run tasks through node tools/run-tasks.mjs` });
    if (!root && scriptEscapes(cmd)) out.push({ file, line: 1, rule: 'conformance', message: `scripts.${name} reaches outside the project (.., an absolute path or ~, cd, $(...), backticks or $VARIABLES); a project script runs plain commands on its own files` });
  }
  return out;
}

/**
 * Finds cycles in the declared workspace dependencies (iterative depth-first search, linear). Returns
 * { cycles, total }: the first `limit` cycles as name paths, and how many back edges were found in all.
 */
export function findCycles(projects, limit = MAX_CYCLES) {
  const byName = new Map(projects.map(p => [p.name, p]));
  const edges = new Map(projects.map(p => [p, [...new Set(DEP_FIELDS.flatMap(f => Object.keys(p.pkg[f] && typeof p.pkg[f] === 'object' ? p.pkg[f] : {})))].map(n => byName.get(n)).filter(t => t && t !== p)]));
  const state = new Map(); // undefined: new, 1: on the stack, 2: done
  const cycles = [];
  let total = 0;
  for (const start of projects) {
    if (state.has(start)) continue;
    const stack = [[start, 0]];
    const path = [start];
    state.set(start, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const [node, index] = frame;
      const next = edges.get(node)[index];
      if (next === undefined) {
        state.set(node, 2);
        stack.pop();
        path.pop();
        continue;
      }
      frame[1]++;
      if (state.get(next) === 1) {
        total++;
        if (cycles.length < limit) cycles.push([...path.slice(path.indexOf(next)), next].map(p => p.name));
      }
      else if (!state.has(next)) {
        state.set(next, 1);
        stack.push([next, 0]);
        path.push(next);
      }
    }
  }
  return { cycles, total };
}

/** Strips // and block comments and trailing commas from JSON with comments (tsconfig, turbo.jsonc). Linear. */
export function parseJsonc(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** The project whose folder holds `abs`, or null (repository root, outside every project). */
function ownerOf(ctx, abs) {
  return ctx.projects.find(p => within(join(ctx.root, p.dir), abs)) ?? null;
}

/**
 * Checks a ts/jsconfig and, through `extends`, the configs it builds on. Each file is checked once, as part of
 * the project that holds it (null: the repository root).
 */
function checkTsconfig(ctx, fileAbs, depth = 0) {
  if (ctx.configsSeen.has(fileAbs)) return [];
  ctx.configsSeen.add(fileAbs);
  const project = ownerOf(ctx, fileAbs);
  const file = toPosix(relative(ctx.root, fileAbs));
  const out = [];
  const add = message => out.push({ file, line: 1, rule: 'tsconfig', message });
  if (!within(ctx.root, fileAbs)) { add('extends a config outside the repository'); return out; }
  let cfg;
  try { cfg = parseJsonc(readFileSync(fileAbs, 'utf8')); } catch {
    add('cannot be parsed, so its path mappings cannot be checked');
    return out;
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { add('is not an object'); return out; }
  const dir = dirname(fileAbs);
  const opts = cfg.compilerOptions && typeof cfg.compilerOptions === 'object' ? cfg.compilerOptions : {};
  const follow = [];
  const exts = typeof cfg.extends === 'string' ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : [];
  // Every path or pattern the config names, under the one specifier character policy.
  const named = [...exts, opts.baseUrl, ...Object.values(opts.paths && typeof opts.paths === 'object' ? opts.paths : {}).flat(),
    ...['rootDir', 'outDir', 'declarationDir', 'tsBuildInfoFile'].map(k => opts[k]), ...['rootDirs', 'typeRoots', 'types'].flatMap(k => [opts[k]].flat()),
    ...['include', 'files'].flatMap(k => Array.isArray(cfg[k]) ? cfg[k] : []), ...(Array.isArray(cfg.references) ? cfg.references.map(r => r?.path) : [])];
  for (const p of named) {
    const chars = specifierShapeProblem(p, 'path') ?? specifierCharProblem(p, { pattern: true });
    if (chars) out.push({ file, line: 1, ...chars });
  }
  if (!project) {
    // Root configs are shared bases: no path mappings, and nothing from inside a project.
    for (const key of ['paths', 'baseUrl', 'rootDirs', 'typeRoots', 'types']) if (opts[key] !== undefined) add(`a root config must not set compilerOptions.${key}; set it in the project's own config`);
    for (const ref of Array.isArray(cfg.references) ? cfg.references : []) {
      if (typeof ref?.path !== 'string' || ownerOf(ctx, resolve(dir, ref.path)) || !within(ctx.root, resolve(dir, ref.path))) add(`references ${ref?.path} reaches into a project; a root config must not reference projects`);
    }
    for (const ext of exts) {
      if (typeof ext !== 'string') { add('extends must be a string'); continue; }
      if (!ext.startsWith('.') && !isAbsolute(ext)) {
        if (ctx.byLower.has(splitBare(ext)?.name.toLowerCase())) add(`extends ${ext}: a root config must not extend a project`);
        continue;
      }
      const target = resolveConfig(dir, ext);
      if (ownerOf(ctx, target)) add(`extends ${ext} reaches into a project; a root config must not extend one`);
      else follow.push(target);
    }
  } else {
    const projectAbs = join(ctx.root, project.dir);
    const inside = p => typeof p === 'string' && !isAbsolute(p) && within(projectAbs, resolve(dir, p.replace(/\*/g, '_')));
    const base = typeof opts.baseUrl === 'string' ? resolve(dir, opts.baseUrl) : dir;
    if (opts.baseUrl !== undefined && !inside(opts.baseUrl)) add(`compilerOptions.baseUrl ${opts.baseUrl} leaves ${project.dir}`);
    if (opts.paths && typeof opts.paths === 'object') {
      for (const [alias, targets] of Object.entries(opts.paths)) {
        for (const t of Array.isArray(targets) ? targets : [targets]) {
          if (typeof t !== 'string' || isAbsolute(t) || !within(projectAbs, resolve(base, t.replace(/\*/g, '_')))) add(`compilerOptions.paths ${alias} -> ${t} leaves ${project.dir}`);
        }
      }
    }
    for (const key of ['rootDir', 'outDir', 'declarationDir', 'tsBuildInfoFile']) if (opts[key] !== undefined && !inside(opts[key])) add(`compilerOptions.${key} ${opts[key]} leaves ${project.dir}`);
    for (const key of ['rootDirs', 'typeRoots']) for (const p of Array.isArray(opts[key]) ? opts[key] : []) if (!inside(p)) add(`compilerOptions.${key} ${p} leaves ${project.dir}`);
    for (const t of Array.isArray(opts.types) ? opts.types : opts.types === undefined ? [] : [opts.types]) {
      if (typeof t !== 'string') { add('compilerOptions.types entries must be strings'); continue; }
      if (t.startsWith('.') || isAbsolute(t) || t.startsWith('\\') || /^[A-Za-z]:/.test(t)) { if (!inside(t)) add(`compilerOptions.types ${t} leaves ${project.dir}`); continue; }
      const problem = checkBare(ctx, project, t);
      if (problem) out.push({ file, line: 1, ...problem });
    }
    for (const key of ['include', 'files']) for (const p of Array.isArray(cfg[key]) ? cfg[key] : []) if (!inside(p)) add(`${key} ${p} leaves ${project.dir}`);
    for (const ref of Array.isArray(cfg.references) ? cfg.references : []) if (!inside(ref?.path)) add(`references ${ref?.path} leaves ${project.dir}`);
    for (const ext of exts) {
      if (typeof ext !== 'string') { add('extends must be a string'); continue; }
      if (ext.startsWith('.') || isAbsolute(ext)) {
        const target = resolveConfig(dir, ext);
        // Inside the project, or a base config outside every project (checked as a root config).
        if (!within(projectAbs, target) && ownerOf(ctx, target)) add(`extends ${ext} reaches into another project; extend its package exports instead`);
        else if (!within(ctx.root, target)) add(`extends ${ext} leaves the repository`);
        else follow.push(target);
      } else {
        const problem = checkBare(ctx, project, ext);
        if (problem) { out.push({ file, line: 1, ...problem }); continue; }
        const parts = splitBare(ext);
        const target = parts && ctx.byLower.get(parts.name.toLowerCase());
        if (target) follow.push(resolveConfig(join(ctx.root, target.dir), parts.subpath === '.' ? './tsconfig.json' : parts.subpath));
      }
    }
  }
  if (depth < 32) {
    for (const target of follow) {
      try { lstatSync(target); } catch { continue; } // a missing base is TypeScript's error, not a boundary one
      out.push(...checkTsconfig(ctx, target, depth + 1));
    }
  }
  return out;
}

function resolveConfig(dir, ext) {
  const target = resolve(dir, ext);
  return extname(target) ? target : `${target}.json`;
}

const ROOT_TURBO_KEYS = new Set(['$schema', 'ui', 'noUpdateNotifier', 'agentGuidance', 'remoteCache', 'cacheDir', 'envMode', 'globalDependencies', 'globalEnv', 'tasks', 'concurrency', 'cacheMaxAge', 'cacheMaxSize']);
const PACKAGE_TURBO_KEYS = new Set(['$schema', 'extends', 'tasks']);
const TASK_KEYS = new Set(['dependsOn', 'inputs', 'outputs', 'cache', 'outputLogs']);

/** Rules for a turbo.json or turbo.jsonc. `isRoot`: the repository root config. Returns messages. */
export function turboConfigProblems(cfg, isRoot) {
  const out = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return ['is not an object'];
  const allowed = isRoot ? ROOT_TURBO_KEYS : PACKAGE_TURBO_KEYS;
  for (const key of Object.keys(cfg)) if (!allowed.has(key)) out.push(`${key} is not allowed here`);
  const badPath = p => typeof p !== 'string' || isAbsolute(p.replace(/^!/, '')) || /^[A-Za-z]:/.test(p.replace(/^!/, '')) || p.replace(/^!/, '').split(/[\\/]/).includes('..');
  if (isRoot) {
    if (JSON.stringify(cfg.remoteCache) !== '{"enabled":false}') out.push('remoteCache must be exactly { "enabled": false }');
    if (cfg.noUpdateNotifier !== true) out.push('noUpdateNotifier must be true');
    if (cfg.agentGuidance !== false) out.push('agentGuidance must be false');
    if (cfg.envMode !== 'strict') out.push('envMode must be "strict"');
    if (cfg.cacheDir !== '.turbo/cache') out.push('cacheDir must be ".turbo/cache"');
    for (const p of Array.isArray(cfg.globalDependencies) ? cfg.globalDependencies : []) if (badPath(p)) out.push(`globalDependencies ${p} leaves the repository`);
    for (const v of Array.isArray(cfg.globalEnv) ? cfg.globalEnv : []) if (v !== 'STUDIO_TOOL_VERSIONS') out.push(`globalEnv ${v} is not allowed; tasks get no other environment variables`);
    if (cfg.tasks?.check?.cache !== false) out.push('tasks.check must set "cache": false');
  } else if (JSON.stringify(cfg.extends) !== '["//"]') {
    out.push('extends must be exactly ["//"]');
  }
  const tasks = cfg.tasks && typeof cfg.tasks === 'object' ? cfg.tasks : {};
  for (const [name, task] of Object.entries(tasks)) {
    if (!task || typeof task !== 'object' || Array.isArray(task)) { out.push(`tasks.${name} is not an object`); continue; }
    for (const key of Object.keys(task)) if (!TASK_KEYS.has(key)) out.push(`tasks.${name}.${key} is not allowed (no env, passThroughEnv or other settings)`);
    const bare = name.includes('#') ? name.split('#')[1] : name;
    if (!isRoot && name.includes('#')) out.push(`tasks.${name}: a project turbo.json names its own tasks only (no package#task)`);
    if (!isRoot && STANDARD_TASKS.has(bare)) {
      for (const key of Object.keys(task)) if (key !== 'outputs' && key !== 'outputLogs') out.push(`tasks.${name}.${key}: a project turbo.json may only add outputs to ${[...STANDARD_TASKS].join('/')}; dependsOn, inputs and cache come from the root turbo.json`);
    }
    if (bare === 'check' && Object.hasOwn(task, 'cache') && task.cache !== false) out.push(`tasks.${name}: check must never be cached`);
    if (task.inputs !== undefined) {
      if (!Array.isArray(task.inputs) || !task.inputs.length || task.inputs.every(p => typeof p === 'string' && p.startsWith('!'))) out.push(`tasks.${name}.inputs must list files; an empty or all-negated list makes every run a cache hit`);
      for (const p of Array.isArray(task.inputs) ? task.inputs : []) if (badPath(p)) out.push(`tasks.${name}.inputs ${p} must stay inside the project`);
    }
    for (const p of Array.isArray(task.outputs) ? task.outputs : []) {
      // Plain globs only: no braces or extglobs (which can expand to ..), no ~, no .. anywhere, no leading /.
      if (badPath(p) || /[{}~()|[\]?\\]|\.\.|^!?\//.test(String(p)) || String(p).includes('$TURBO_ROOT$')) out.push(`tasks.${name}.outputs ${p} must be a plain glob inside the project (no {}, (), [], |, ?, ~, \\, .. or leading /)`);
    }
    if (bare === 'check' && Array.isArray(task.outputs) && task.outputs.length) out.push(`tasks.${name}: check must not write outputs`);
  }
  return out;
}

function checkTurboConfigs(ctx, dirAbs, isRoot) {
  const out = [];
  const present = ['turbo.json', 'turbo.jsonc'].filter(name => {
    try { return lstatSync(join(dirAbs, name)).isFile(); } catch { return false; }
  });
  if (present.length > 1) out.push({ file: toPosix(relative(ctx.root, join(dirAbs, 'turbo.jsonc'))), line: 1, rule: 'turbo-config', message: 'turbo.json and turbo.jsonc side by side; keep one' });
  for (const name of present) {
    const file = toPosix(relative(ctx.root, join(dirAbs, name)));
    let cfg;
    try { cfg = parseJsonc(readFileSync(join(dirAbs, name), 'utf8')); } catch {
      out.push({ file, line: 1, rule: 'turbo-config', message: 'cannot be parsed' });
      continue;
    }
    for (const message of turboConfigProblems(cfg, isRoot)) out.push({ file, line: 1, rule: 'turbo-config', message });
  }
  if (isRoot && !present.length) out.push({ file: 'turbo.json', line: 1, rule: 'turbo-config', message: 'the root turbo.json is missing' });
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Files

/** Whether `root` is the top of a git checkout (then git decides which files exist). */
function existsLink(path) {
  try { lstatSync(path); return true; } catch { return false; }
}

function gitTop(root) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 }).trim();
    return realpathSync(top) === realpathSync(root);
  } catch { return false; }
}

/** Files below `tops` (posix, relative): from git when `useGit`, else by walking without following links. */
function listFiles(root, tops, useGit) {
  const problems = [];
  if (useGit) {
    const out = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '-co', '--exclude-standard', '-z', '--', ...tops], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
    const files = [...new Set(out.split('\0').filter(Boolean))].sort();
    if (files.length > MAX_FILES) throw new Error(`more than ${MAX_FILES} files to check`);
    return { files, problems };
  }
  const files = [];
  const stack = tops.map(t => [t, 0]);
  while (stack.length) {
    const [dir, level] = stack.pop();
    if (level > MAX_DEPTH) { problems.push({ file: dir, line: 1, rule: 'input', message: `more than ${MAX_DEPTH} folder levels` }); continue; }
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== '.git') stack.push([rel, level + 1]); } else files.push(rel);
      if (files.length > MAX_FILES) throw new Error(`more than ${MAX_FILES} files to check`);
    }
  }
  return { files: files.sort(), problems };
}

/** Runs every rule. Returns { projects, problems } with problems sorted by file and line. */
/**
 * The organisation scope every workspace name carries: the scope of the root package.json name, which must be
 * @scope/name in lower case. Returns '@scope', or null. The generator takes the scope from here too.
 */
export function repoScope(rootPkg) {
  const m = typeof rootPkg?.name === 'string' ? /^(@[a-z0-9][a-z0-9._-]*)\/[a-z0-9][a-z0-9._-]*$/.exec(rootPkg.name) : null;
  return m ? m[1] : null;
}

/**
 * Every workspace package is named <scope>/<studio.scope>, with the root's scope, exactly (case included), and
 * no workspace takes the root's own name. Bare-name readings of CSS url(), markup URLs and new URL() rely on
 * workspace names being scoped (an unscoped name looks like a relative folder).
 */
function scopeProblems(ctx, rootPkg) {
  const scope = repoScope(rootPkg);
  if (!scope) return [{ file: 'package.json', line: 1, rule: 'conformance', message: 'the root package.json name must be @<scope>/<name> in lower case; every workspace package name carries that scope' }];
  const problems = [];
  for (const p of ctx.projects) {
    const want = p.scope ? `${scope}/${p.scope}` : null;
    if (want ? p.name !== want : !p.name.startsWith(`${scope}/`)) {
      problems.push({ file: `${p.dir}/package.json`, line: 1, rule: 'conformance', message: `the package name must be ${want ?? `${scope}/<studio.scope>`} (the root package.json's scope), not ${p.name}` });
    }
    if (p.name.toLowerCase() === rootPkg.name.toLowerCase()) {
      problems.push({ file: `${p.dir}/package.json`, line: 1, rule: 'conformance', message: `${p.name} is the root package's name` });
    }
  }
  return problems;
}

export function checkRepo(root, { git } = {}) {
  const absRoot = resolve(root);
  const { projects, problems } = loadProjects(absRoot);
  const ctx = { root: absRoot, projects, byLower: new Map(projects.map(p => [p.name.toLowerCase(), p])), configsSeen: new Set() };

  const rootPkg = readJson(join(absRoot, 'package.json'));
  problems.push(...scopeProblems(ctx, rootPkg));
  problems.push(...dependencySpecProblems(ctx, 'package.json', rootPkg, null));
  for (const name of ['turbo.lock', 'microfrontends.json', 'microfrontends.jsonc']) {
    if (existsLink(join(absRoot, name))) problems.push({ file: name, line: 1, rule: 'turbo-config', message: `${name} is not allowed: it configures turbo outside turbo.json` });
  }
  problems.push(...scriptTurboProblems('package.json', rootPkg.scripts && typeof rootPkg.scripts === 'object' ? rootPkg.scripts : {}, { root: true }));
  if (Object.hasOwn(rootPkg, 'turbo')) problems.push({ file: 'package.json', line: 1, rule: 'turbo-config', message: 'a "turbo" key in package.json is not allowed; use turbo.json' });
  problems.push(...checkTurboConfigs(ctx, absRoot, true));
  for (const name of readdirSync(absRoot)) {
    if (CONFIG_RE.test(name)) problems.push(...checkTsconfig(ctx, join(absRoot, name)));
  }
  const { cycles, total } = findCycles(projects);
  for (const cycle of cycles) {
    problems.push({ file: `${ctx.byLower.get(cycle[0].toLowerCase()).dir}/package.json`, line: 1, rule: 'cycle', message: `workspace dependencies form a cycle: ${cycle.join(' -> ')}` });
  }
  if (total > cycles.length) problems.push({ file: 'package.json', line: 1, rule: 'cycle', message: `${total - cycles.length} more cycle(s) not listed; fix the ones above first` });

  const tops = [...new Set(['products', 'packages', ...projects.map(p => p.dir.split('/')[0])])].filter(t => {
    try { return lstatSync(join(absRoot, t)).isDirectory(); } catch { return false; }
  });
  const useGit = git ?? gitTop(absRoot);
  const listed = listFiles(absRoot, tops, useGit);
  problems.push(...listed.problems);
  // A committed .turbo/ folder (anywhere) can carry a turbo link config or poisoned cache entries.
  const turboDirs = new Set();
  for (const file of useGit ? listFiles(absRoot, [], true).files : listed.files) {
    const segments = file.split('/');
    const at = segments.indexOf('.turbo');
    if (at >= 0 && at < segments.length - 1) turboDirs.add(segments.slice(0, at + 1).join('/'));
  }
  for (const dir of turboDirs) problems.push({ file: dir, line: 1, rule: 'turbo-config', message: 'a .turbo folder must not be committed (it holds turbo link settings and cache entries); remove it and keep .turbo/ in .gitignore' });
  const byProject = new Map(projects.map(p => [p, []]));
  for (const file of listed.files) {
    const project = projects.find(p => file.startsWith(`${p.dir}/`));
    if (project) byProject.get(project).push(file);
    else if (!(file.split('/').length === 2 && file.toLowerCase().endsWith('.md'))) {
      problems.push({ file, line: 1, rule: 'layout', message: 'belongs to no project; products/ and packages/ hold only project folders (with a package.json) and *.md files' });
    }
  }

  for (const project of projects) {
    problems.push(...checkPackageJson(ctx, project));
    problems.push(...checkTurboConfigs(ctx, join(absRoot, project.dir), false));
    const files = byProject.get(project);
    if (project.type === 'product' && !files.includes(`${project.dir}/README.md`)) {
      problems.push({ file: `${project.dir}/README.md`, line: 1, rule: 'conformance', message: 'a product needs a README.md (subdomain, accent, character, specification)' });
    }
    for (const file of files) {
      const fileAbs = join(absRoot, file);
      let st;
      try { st = lstatSync(fileAbs); } catch { continue; } // deleted but still tracked
      if (st.isSymbolicLink()) { problems.push({ file, line: 1, rule: 'symlink', message: 'symbolic links are not allowed inside a project; they can point into another project' }); continue; }
      if (!st.isFile()) { problems.push({ file, line: 1, rule: 'input', message: 'not a regular file (a git submodule?); it cannot be checked' }); continue; }
      if (file.slice(project.dir.length + 1).split('/').length > MAX_DEPTH) { problems.push({ file, line: 1, rule: 'input', message: `more than ${MAX_DEPTH} folder levels` }); continue; }
      const name = basename(file);
      const ext = extname(name).toLowerCase();
      if (CONFIG_RE.test(name)) { problems.push(...checkTsconfig(ctx, fileAbs)); continue; }
      if (/^microfrontends\.jsonc?$/.test(name)) { problems.push({ file, line: 1, rule: 'turbo-config', message: `${name} configures turbo's proxy and is not allowed` }); continue; }
      if (TURBO_RE.test(name)) {
        if (dirname(file) !== project.dir) problems.push({ file, line: 1, rule: 'turbo-config', message: 'turbo config belongs at the project root' });
        continue;
      }
      if (BUILD_CONFIG.test(name)) {
        problems.push({ file, line: 1, rule: 'file-type', message: 'build configuration lives at the repository root and is reviewed there' });
        continue;
      }
      if (/\.module\.css$/i.test(name)) {
        problems.push({ file, line: 1, rule: 'file-type', message: 'CSS Modules are not part of the stack; write plain CSS' });
        continue;
      }
      if (PREPROCESSOR_EXT.has(ext)) {
        problems.push({ file, line: 1, rule: 'file-type', message: PREPROCESSOR_MESSAGE });
        continue;
      }
      if (!SCRIPT_EXT.has(ext) && !STYLE_EXT.has(ext) && !MARKUP_EXT.has(ext)) {
        if (!isInertFile(name)) {
          problems.push({ file, line: 1, rule: 'file-type', message: `${ext || name} files are not read by the boundary check and are not known to be inert; extend tools/boundaries.mjs first` });
        }
        continue;
      }
      if (st.size > MAX_FILE_BYTES) { problems.push({ file, line: 1, rule: 'input', message: `larger than ${MAX_FILE_BYTES} bytes; too large to check` }); continue; }
      const src = readFileSync(fileAbs, 'utf8');
      let found;
      if (SCRIPT_EXT.has(ext)) found = scriptSpecifiers(src);
      else if (STYLE_EXT.has(ext)) found = styleSpecifiers(src);
      else {
        found = markupSpecifiers(src, { svg: ext === '.svg' });
        for (const p of preprocessorMarkupProblems(src)) problems.push({ file, ...p });
      }
      for (const p of found.problems.slice(0, MAX_FILE_PROBLEMS)) problems.push({ file, ...p });
      if (found.problems.length > MAX_FILE_PROBLEMS) problems.push({ file, line: found.problems[MAX_FILE_PROBLEMS].line, rule: found.problems[MAX_FILE_PROBLEMS].rule, message: `${found.problems.length - MAX_FILE_PROBLEMS} more problem(s) in this file not listed` });
      for (const s of found.specs) {
        // The specifier's own rule first (its message is the more specific); then the one character policy.
        const p = specifierShapeProblem(s.spec, s.kind, { trailingSlash: MARKUP_EXT.has(ext), pattern: s.kind === 'glob' })
          ?? (SCRIPT_EXT.has(ext) ? scriptAbsoluteProblem(s.spec, s.kind) : null) ?? checkSpecifier(ctx, project, fileAbs, s) ?? specifierCharProblem(s.spec, { pattern: s.kind === 'glob' });
        if (p) problems.push({ file, line: s.line, ...p });
      }
    }
  }
  problems.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return { projects, problems };
}

export function main(argv, { cwd = process.cwd(), log = console.log, error = console.error } = {}) {
  const root = resolve(cwd, argv[0] ?? '.');
  let result;
  try { result = checkRepo(root); } catch (e) {
    error(`boundaries: ${e.message}`);
    return 2;
  }
  for (const p of result.problems) error(`${p.file}:${p.line}: ${p.rule}: ${p.message}`);
  if (result.problems.length) {
    error(`boundaries: ${result.problems.length} problem(s) in ${result.projects.length} project(s). See docs/monorepo.md.`);
    return 1;
  }
  log(`boundaries: ${result.projects.length} project(s) checked, no problems.`);
  return 0;
}

/* node:coverage ignore next */
if (import.meta.main) process.exitCode = main(process.argv.slice(2));
