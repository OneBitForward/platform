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
//   conformance          a project without build/check/lint/test scripts, a product without README.md, or a
//                        script that calls turbo directly (tools/run-tasks.mjs is the only way to run it)
//   product-to-product   a product depends on or imports another product
//   shared-to-product    a shared package depends on or imports a product
//   cycle                workspace dependencies that form a cycle
//   undeclared-dependency  a project imports a workspace package that its package.json does not declare
//   case-variant         a workspace package name spelled with different upper/lower case
//   dependency-spec      a workspace dependency that is not "*", or a file:/link:/workspace:/portal:/path spec
//   deep-import          an import of another project's subpath that its package.json `exports` does not export
//   outside-project      a relative, absolute or file: path that leaves the project: JS imports, CSS/Sass/Less
//                        @import/@use/@forward/url()/image-set(), HTML src/href/srcset/style, new URL(...,
//                        import.meta.url), new Worker('...'), import.meta.glob(), /// <reference path>
//   absolute-path        in a prototype (products/<name>/prototype/) an absolute path other than /ds/<file>;
//                        elsewhere an absolute asset path into /node_modules, /@fs or /@id, or with a .. segment
//   importmap            a <script type="importmap">: it remaps imports where this check cannot see
//   non-literal-import   import(), require(), require.resolve(), import.meta.resolve() or import.meta.glob()
//                        with a computed argument
//   unsafe-loader        createRequire, require used as a value, eval(), Function(), _load, getBuiltinModule,
//                        or an import of node:module (register, createRequire): imports that cannot be checked
//   url-import           a JS import of an http:, https:, data: or blob: URL
//   unknown-import-map   a #specifier that is not in the project's package.json `imports`
//   package-entry        an exports/imports/main/module/browser/types/bin target outside the project
//   tsconfig             a ts/jsconfig (or a file it extends) that maps paths, sets baseUrl/rootDirs/outDir/
//                        include/references outside the project, extends into another project, or cannot be
//                        parsed; a root config may not map paths or extend or reference into any project
//   turbo-config         a turbo.json/turbo.jsonc or package.json `turbo` key that could leak or poison the cache:
//                        remote cache, env pass-through, inputs/outputs outside the project, inputs that
//                        exclude everything, a cached `check`, unknown keys
//   file-type            a file type this check does not read and does not know to be inert (.vue, .svelte,
//                        .astro, .mdx, .wasm, ...): extend the check before using it
//   symlink              a symbolic link inside a project, or a project folder that is a link
//   input                a file too large, too many files or too deep a tree to check (fails closed)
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
export const STYLE_EXT = new Set(['.css', '.scss', '.sass', '.less']);
export const MARKUP_EXT = new Set(['.html', '.htm', '.svg']);
// Files that cannot import anything. Everything else that is not scanned fails (`file-type`).
export const INERT_EXT = new Set(['.json', '.md', '.txt', '.woff', '.woff2', '.ttf', '.otf', '.eot', '.png', '.jpg', '.jpeg', '.gif',
  '.webp', '.avif', '.ico', '.bmp', '.map', '.webmanifest', '.yml', '.yaml', '.csv', '.pdf', '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.lock']);
export const INERT_NAMES = new Set(['LICENSE', 'LICENCE', 'NOTICE', 'README', 'CHANGELOG', '.gitkeep', '.gitignore', '.gitattributes', '.npmignore', '.editorconfig']);
const TYPES = new Set(Object.keys(EDGE_POLICY));
const TYPE_FOLDER = { product: 'products', shared: 'packages' };
const SCOPE_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const CONFIG_RE = /^[tj]sconfig(?:\.[\w.-]+)?\.json$/;
const TURBO_RE = /^turbo\.jsonc?$/;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const ENTRY_FIELDS = ['exports', 'main', 'module', 'browser', 'types', 'typings', 'bin'];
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
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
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
        else specs.add(v, tok.line, 'import');
      } else if (isPunc(next, '.') && at(k + 2).v === 'resolve' && isPunc(at(k + 3), '(')) {
        const v = firstArg(k + 4);
        if (v === null) computed(tok.line, 'require.resolve()');
        else specs.add(v, tok.line, 'import');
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
      if (v !== null && isPunc(at(k + 3), ',') && at(k + 4).v === 'import' && isPunc(at(k + 5), '.') && at(k + 6).v === 'meta') specs.add(v, tok.line, 'url');
    } else if ((tok.v === 'Worker' || tok.v === 'SharedWorker') && prev.t === 'id' && prev.v === 'new' && isPunc(next, '(')) {
      const v = literal(at(k + 2));
      if (v !== null) specs.add(v, tok.line, 'asset');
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
  // TypeScript triple-slash references live in comments, which the tokenizer skips.
  for (const m of src.matchAll(/^[ \t]{0,64}\/\/\/[ \t]{0,64}<reference[ \t]{1,64}(path|types)[ \t]{0,64}=[ \t]{0,64}(["'])([^"'\n]{0,512})\2/gm)) {
    specs.add(m[1] === 'path' && !/^[./]/.test(m[3]) ? `./${m[3]}` : m[3], lineOf(lines, m.index), 'import');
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

/** Quoted strings in a region of CSS. */
function cssStrings(region) {
  return [...region.matchAll(/"([^"\n]{0,4096})"|'([^'\n]{0,4096})'/g)].map(m => m[1] ?? m[2]);
}

/**
 * CSS, Sass and Less references: @import/@use/@forward (with Less options), url() and image-set() strings.
 * Escapes are undone; the raw and the decoded text are both read. kind: 'style' for module rules, 'asset'.
 */
export function styleSpecifiers(src) {
  const specs = new SpecList();
  const lines = lineStarts(src);
  const decoded = decodeCssEscapes(src);
  for (const text of decoded === src ? [src] : [src, decoded]) {
    const lineAt = index => (text === src ? lineOf(lines, index) : lineOf(lines, Math.min(index, src.length - 1)));
    for (const m of text.matchAll(/@(?:import|use|forward)\b([^;\n{}]{0,4096})/gi)) {
      const body = m[1];
      const strings = cssStrings(body);
      if (!strings.length) {
        // Unquoted (Sass indented syntax or url(...)): the first token after any (options).
        const bare = body.replace(/^\s*\([^)]{0,256}\)/, '').trim().split(/[\s,]/)[0];
        if (bare && !/^url\(/i.test(bare)) specs.add(bare, lineAt(m.index), 'style');
      }
      for (const s of strings) specs.add(s, lineAt(m.index), 'style');
    }
    for (const m of text.matchAll(/url\(\s{0,64}(?:"([^"\n]{0,4096})"|'([^'\n]{0,4096})'|([^'"()\s]{1,4096}))\s{0,64}\)/gi)) {
      specs.add(m[1] ?? m[2] ?? m[3], lineAt(m.index), 'asset');
    }
    for (const m of text.matchAll(/image-set\(([^()]{0,4096}(?:\([^()]{0,4096}\)[^()]{0,4096}){0,8})\)/gi)) {
      for (const s of cssStrings(m[1])) specs.add(s, lineAt(m.index), 'asset');
    }
  }
  return specs.list;
}

const NAMED_REFS = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", period: '.', sol: '/', bsol: '\\', colon: ':', num: '#', quest: '?',
  percnt: '%', equals: '=', Tab: '\t', NewLine: '\n', nbsp: '\u00a0', lowbar: '_', hyphen: '-', dash: '-', commat: '@',
  excl: '!', comma: ',', semi: ';', lpar: '(', rpar: ')', ast: '*', plus: '+', dollar: '$', grave: '`', tilde: '~',
};

/** Undoes HTML character references. Returns { text, unknown } where unknown lists unrecognised named references. */
export function decodeHtmlEntities(s) {
  const unknown = [];
  const text = s.replace(/&(#[0-9]{1,8}|#[xX][0-9a-fA-F]{1,8}|[A-Za-z][A-Za-z0-9]{0,31});?/g, (all, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD';
    }
    if (Object.hasOwn(NAMED_REFS, ref)) return NAMED_REFS[ref];
    unknown.push(all);
    return all;
  });
  return { text, unknown };
}

/** What a browser does to a URL before resolving it: strip tabs and newlines, trim, \ becomes /. */
function normalizeUrl(s) {
  return s.replace(/[\t\n\r]/g, '').trim().replace(/\\/g, '/');
}

const URL_ATTRS = 'src|href|xlink:href|srcset|imagesrcset|action|formaction|data|poster|background|manifest|ping|cite|longdesc|codebase|archive|usemap|lowsrc';
const ATTR_RE = new RegExp(`(?:^|[\\s"'/])(${URL_ATTRS}|style)\\s{0,64}=\\s{0,64}(?:"([^"]{0,8192})"|'([^']{0,8192})'|([^\\s"'<>=\`]{1,8192}))`, 'gi');

/**
 * HTML/SVG references: URL attributes (quoted or not, character references undone), style attributes and
 * <style> blocks, and module specifiers in inline scripts. A <script type="importmap"> is a problem.
 */
export function markupSpecifiers(src) {
  const specs = new SpecList();
  const problems = [];
  const lines = lineStarts(src);
  const addUrl = (raw, index) => {
    const { text, unknown } = decodeHtmlEntities(raw);
    const line = lineOf(lines, index);
    if (unknown.length) problems.push({ line, rule: 'outside-project', message: `unknown character reference ${unknown[0]} in a URL; write the character itself` });
    specs.add(normalizeUrl(text), line, 'asset');
  };
  for (const m of src.matchAll(ATTR_RE)) {
    const name = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4];
    if (name === 'style') {
      for (const s of styleSpecifiers(decodeHtmlEntities(value).text)) specs.add(normalizeUrl(s.spec), lineOf(lines, m.index), 'asset');
    } else if (name === 'srcset' || name === 'imagesrcset') {
      for (const part of value.split(',')) {
        const url = part.trim().split(/\s/)[0];
        if (url) addUrl(url, m.index);
      }
    } else {
      addUrl(value, m.index);
    }
  }
  const lower = src.toLowerCase();
  for (const tag of ['script', 'style']) {
    let from = 0;
    while (true) {
      const open = lower.indexOf(`<${tag}`, from);
      if (open < 0) break;
      // The end of the start tag, outside quoted attribute values, within a bounded length.
      let j = open + tag.length + 1;
      let quote = null;
      const limit = Math.min(src.length, open + 8192);
      while (j < limit && (quote || src[j] !== '>')) {
        if (quote) { if (src[j] === quote) quote = null; } else if (src[j] === '"' || src[j] === "'") quote = src[j];
        j++;
      }
      if (j >= limit) { from = open + 1; continue; }
      const startTag = decodeHtmlEntities(src.slice(open, j)).text;
      const close = lower.indexOf(`</${tag}`, j);
      const end = close < 0 ? src.length : close;
      const body = src.slice(j + 1, end);
      const offset = lineOf(lines, j) - 1;
      if (tag === 'style') {
        for (const s of styleSpecifiers(body)) specs.add(s.spec, s.line + offset, s.kind);
      } else {
        const type = (/(?:^|[\s"'/])type\s{0,64}=\s{0,64}(?:"([^"]{0,256})"|'([^']{0,256})'|([^\s"'<>=`]{1,256}))/i.exec(startTag.slice(7)) ?? []).slice(1).find(v => v !== undefined)?.trim().toLowerCase() ?? '';
        if (type === 'importmap') {
          problems.push({ line: lineOf(lines, open), rule: 'importmap', message: 'import maps remap imports where the boundary check cannot see; import by package name instead' });
        } else if (!/json/.test(type)) {
          const inner = scriptSpecifiers(body);
          for (const s of inner.specs) specs.add(s.spec, s.line + offset, s.kind);
          for (const p of inner.problems) problems.push({ ...p, line: p.line + offset });
        }
      }
      from = end + 1;
    }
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

/** Whether `subpath` is exported by package.json `exports` (string, conditions, subpath keys, one-star patterns). */
export function isExported(pkg, subpath) {
  const exp = pkg.exports;
  if (exp === undefined) return subpath === '.';
  if (typeof exp === 'string' || Array.isArray(exp)) return subpath === '.';
  if (exp === null || typeof exp !== 'object') return false;
  const keys = Object.keys(exp);
  if (!keys.some(k => k.startsWith('.'))) return subpath === '.'; // a conditions object for "."
  if (Object.hasOwn(exp, subpath)) return exp[subpath] !== null;
  let best = null;
  for (const key of keys) {
    const star = key.indexOf('*');
    if (star < 0 || key.indexOf('*', star + 1) >= 0) continue;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (subpath.length >= prefix.length + suffix.length && subpath.startsWith(prefix) && subpath.endsWith(suffix)) {
      const matched = subpath.slice(prefix.length, subpath.length - suffix.length);
      if (matched.split('/').some(s => s === '..' || s === '.')) continue;
      if (!best || prefix.length > best.prefix.length) best = { key, prefix };
    }
  }
  return best ? exp[best.key] !== null : false;
}

function importMapHas(pkg, spec) {
  const imp = pkg.imports;
  if (!imp || typeof imp !== 'object') return false;
  if (Object.hasOwn(imp, spec)) return imp[spec] !== null;
  return Object.keys(imp).some(key => {
    const star = key.indexOf('*');
    if (star < 0) return false;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    return spec.length >= prefix.length + suffix.length && spec.startsWith(prefix) && spec.endsWith(suffix) && imp[key] !== null;
  });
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

/** An absolute (site-root) asset path: allowed only as /ds/<file> in a prototype, or inside the project elsewhere. */
function absoluteProblem(spec, inPrototype) {
  const path = decodeSafe(spec.split(/[?#]/)[0]);
  if (inPrototype) {
    return PROTOTYPE_DS.test(path) && !path.split('/').some(s => s === '.' || s === '..')
      ? null
      : { rule: 'absolute-path', message: `${spec}: a prototype may use absolute paths only as /ds/<file> (the design system dist)` };
  }
  const segments = path.split('/');
  if (segments.some(s => s === '..') || ['node_modules', '@fs', '@id'].includes(segments[1])) {
    return { rule: 'absolute-path', message: `${spec} reaches outside the project` };
  }
  return null;
}

/** Checks one specifier found in `fileAbs` of `project`. Returns a problem or null. */
function checkSpecifier(ctx, project, fileAbs, { spec, kind }) {
  const projectAbs = join(ctx.root, project.dir);
  const inPrototype = project.type === 'product' && within(join(projectAbs, 'prototype'), fileAbs);
  const relativePath = s => {
    const target = resolve(dirname(fileAbs), s);
    return within(projectAbs, target) ? null : { rule: 'outside-project', message: `${spec} leaves ${project.dir}; use the other package's exports` };
  };
  if (kind === 'asset' || kind === 'style' || kind === 'glob') {
    if (spec.includes('${') || spec.includes('{{')) return null; // template placeholders, not paths
    if (kind === 'style') {
      if (/^sass:/i.test(spec)) return null;
      if (/^pkg:/i.test(spec)) return checkBare(ctx, project, spec.slice(4));
      if (spec.startsWith('~')) return checkBare(ctx, project, spec.slice(1));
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
    return relativePath(decodeSafe(spec.split(/[?#]/)[0]));
  }
  if (kind === 'url') {
    if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith('//')) return null;
    if (spec.startsWith('/')) return absoluteProblem(spec, inPrototype);
    const target = resolve(dirname(fileAbs), decodeSafe(spec));
    return within(projectAbs, target) ? null : { rule: 'outside-project', message: `new URL(${JSON.stringify(spec)}, import.meta.url) leaves ${project.dir}` };
  }
  if (spec === 'module' || spec === 'node:module') return { rule: 'unsafe-loader', message: `${spec} can register loaders and create require functions; imports through it cannot be checked` };
  if (spec.startsWith('node:')) return null;
  if (/^(?:https?|data|blob):/i.test(spec)) return { rule: 'url-import', message: `import of ${spec.slice(0, 40)} is not allowed` };
  if (inPrototype && spec.startsWith('/ds/')) return absoluteProblem(spec, true);
  if (/^file:/i.test(spec) || spec.startsWith('/') || /^[A-Za-z]:[\\/]/.test(spec) || spec.startsWith('\\')) {
    return { rule: 'outside-project', message: `absolute import ${spec} is not allowed; use a relative path inside the project or a package name` };
  }
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('.\\') || spec.startsWith('..\\')) {
    const target = resolve(dirname(fileAbs), spec.replace(/\\/g, '/'));
    return within(projectAbs, target) ? null : { rule: 'outside-project', message: `${spec} leaves ${project.dir}; import the other package by name` };
  }
  if (spec.startsWith('#')) {
    return importMapHas(project.pkg, spec) ? null : { rule: 'unknown-import-map', message: `${spec} is not in ${project.dir}/package.json imports` };
  }
  return checkBare(ctx, project, spec);
}

function checkBare(ctx, project, spec) {
  const parts = splitBare(spec);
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
  if (!isExported(target.pkg, parts.subpath)) {
    return { rule: 'deep-import', message: `${spec}: ${parts.subpath} is not in ${target.name}'s package.json exports` };
  }
  return null;
}

/** Checks package.json dependency maps, entry targets, scripts and the turbo key of one project. */
function checkPackageJson(ctx, project) {
  const out = [];
  const file = `${project.dir}/package.json`;
  const pkg = project.pkg;
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, spec] of Object.entries(deps)) {
      const target = ctx.byLower.get(name.toLowerCase());
      if (typeof spec === 'string' && /^(?:file:|link:|workspace:|portal:|\.{0,2}\/|~\/|[A-Za-z]:[\\/])/.test(spec)) {
        out.push({ file, line: 1, rule: 'dependency-spec', message: `${field}.${name}: ${spec} points at a folder; depend on workspaces by name with "*"` });
      }
      if (typeof spec === 'string' && spec.startsWith('npm:')) {
        const aliased = spec.slice(4).replace(/@[^@/]*$/, '');
        if (ctx.byLower.has(aliased.toLowerCase())) out.push({ file, line: 1, rule: 'dependency-spec', message: `${field}.${name} aliases the workspace ${aliased}` });
      }
      if (!target || target === project) continue;
      if (target.name !== name) { out.push({ file, line: 1, rule: 'case-variant', message: `${field}.${name} is spelled differently from the workspace package ${target.name}` }); continue; }
      const edge = edgeProblem(project, target);
      if (edge) out.push({ file, line: 1, ...edge });
      if (field !== 'peerDependencies' && spec !== '*') out.push({ file, line: 1, rule: 'dependency-spec', message: `${field}.${name}: a workspace dependency must be "*"` });
    }
  }
  const projectAbs = join(ctx.root, project.dir);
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
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  for (const name of REQUIRED_SCRIPTS) {
    if (typeof scripts[name] !== 'string' || !scripts[name].trim()) out.push({ file, line: 1, rule: 'conformance', message: `scripts.${name} is missing; every project defines ${REQUIRED_SCRIPTS.join(', ')} (turbo skips a missing one silently)` });
  }
  out.push(...scriptTurboProblems(file, scripts));
  if (Object.hasOwn(pkg, 'turbo')) out.push({ file, line: 1, rule: 'turbo-config', message: 'a "turbo" key in package.json is not allowed; use turbo.json' });
  return out;
}

function scriptTurboProblems(file, scripts) {
  return Object.entries(scripts)
    .filter(([, cmd]) => typeof cmd === 'string' && /\bturbo\b/i.test(cmd))
    .map(([name]) => ({ file, line: 1, rule: 'conformance', message: `scripts.${name} mentions turbo; run tasks through node tools/run-tasks.mjs` }));
}

/** Finds cycles in the declared workspace dependencies (iterative depth-first search, linear). */
export function findCycles(projects) {
  const byName = new Map(projects.map(p => [p.name, p]));
  const edges = new Map(projects.map(p => [p, [...new Set(DEP_FIELDS.flatMap(f => Object.keys(p.pkg[f] && typeof p.pkg[f] === 'object' ? p.pkg[f] : {})))].map(n => byName.get(n)).filter(t => t && t !== p)]));
  const state = new Map(); // undefined: new, 1: on the stack, 2: done
  const cycles = [];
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
      if (state.get(next) === 1) cycles.push([...path.slice(path.indexOf(next)), next].map(p => p.name));
      else if (!state.has(next)) {
        state.set(next, 1);
        stack.push([next, 0]);
        path.push(next);
      }
    }
  }
  return cycles;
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
  if (!project) {
    // Root configs are shared bases: no path mappings, and nothing from inside a project.
    for (const key of ['paths', 'baseUrl', 'rootDirs']) if (opts[key] !== undefined) add(`a root config must not set compilerOptions.${key}; set it in the project's own config`);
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
    if (bare === 'check' && Object.hasOwn(task, 'cache') && task.cache !== false) out.push(`tasks.${name}: check must never be cached`);
    if (task.inputs !== undefined) {
      if (!Array.isArray(task.inputs) || !task.inputs.length || task.inputs.every(p => typeof p === 'string' && p.startsWith('!'))) out.push(`tasks.${name}.inputs must list files; an empty or all-negated list makes every run a cache hit`);
      for (const p of Array.isArray(task.inputs) ? task.inputs : []) if (badPath(p)) out.push(`tasks.${name}.inputs ${p} must stay inside the project`);
    }
    for (const p of Array.isArray(task.outputs) ? task.outputs : []) if (badPath(p) || String(p).includes('$TURBO_ROOT$')) out.push(`tasks.${name}.outputs ${p} must stay inside the project`);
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
export function checkRepo(root, { git } = {}) {
  const absRoot = resolve(root);
  const { projects, problems } = loadProjects(absRoot);
  const ctx = { root: absRoot, projects, byLower: new Map(projects.map(p => [p.name.toLowerCase(), p])), configsSeen: new Set() };

  const rootPkg = readJson(join(absRoot, 'package.json'));
  problems.push(...scriptTurboProblems('package.json', rootPkg.scripts && typeof rootPkg.scripts === 'object' ? rootPkg.scripts : {}));
  if (Object.hasOwn(rootPkg, 'turbo')) problems.push({ file: 'package.json', line: 1, rule: 'turbo-config', message: 'a "turbo" key in package.json is not allowed; use turbo.json' });
  problems.push(...checkTurboConfigs(ctx, absRoot, true));
  for (const name of readdirSync(absRoot)) {
    if (CONFIG_RE.test(name)) problems.push(...checkTsconfig(ctx, join(absRoot, name)));
  }
  for (const cycle of findCycles(projects)) {
    problems.push({ file: `${ctx.byLower.get(cycle[0].toLowerCase()).dir}/package.json`, line: 1, rule: 'cycle', message: `workspace dependencies form a cycle: ${cycle.join(' -> ')}` });
  }

  const tops = [...new Set(['products', 'packages', ...projects.map(p => p.dir.split('/')[0])])].filter(t => {
    try { return lstatSync(join(absRoot, t)).isDirectory(); } catch { return false; }
  });
  const listed = listFiles(absRoot, tops, git ?? gitTop(absRoot));
  problems.push(...listed.problems);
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
      if (TURBO_RE.test(name)) {
        if (dirname(file) !== project.dir) problems.push({ file, line: 1, rule: 'turbo-config', message: 'turbo config belongs at the project root' });
        continue;
      }
      if (!SCRIPT_EXT.has(ext) && !STYLE_EXT.has(ext) && !MARKUP_EXT.has(ext)) {
        if (!INERT_EXT.has(ext) && !INERT_NAMES.has(name) && !INERT_NAMES.has(name.replace(/\.[^.]*$/, ''))) {
          problems.push({ file, line: 1, rule: 'file-type', message: `${ext || name} files are not read by the boundary check and are not known to be inert; extend tools/boundaries.mjs first` });
        }
        continue;
      }
      if (st.size > MAX_FILE_BYTES) { problems.push({ file, line: 1, rule: 'input', message: `larger than ${MAX_FILE_BYTES} bytes; too large to check` }); continue; }
      const src = readFileSync(fileAbs, 'utf8');
      let found;
      if (SCRIPT_EXT.has(ext)) found = scriptSpecifiers(src);
      else if (STYLE_EXT.has(ext)) found = { specs: styleSpecifiers(src), problems: [] };
      else found = markupSpecifiers(src);
      for (const p of found.problems) problems.push({ file, ...p });
      for (const s of found.specs) {
        const p = checkSpecifier(ctx, project, fileAbs, s);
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
