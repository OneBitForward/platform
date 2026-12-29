// Project boundary check for the monorepo. Node built-ins only; it reads files as data and runs nothing.
//
//   node tools/boundaries.mjs [repo-root]
//
// Every workspace (root package.json `workspaces`) is a project with a `studio` field in its package.json:
//   { "studio": { "type": "product" | "shared", "scope": "<folder name>" } }
// Products live in products/<scope>, shared packages in packages/<scope>.
//
// Rules (exit 1, one "file:line: rule: message" per finding):
//   tag                  missing or invalid `studio` field, wrong folder for the type, duplicate name
//   product-to-product   a product depends on or imports another product
//   shared-to-product    a shared package depends on or imports a product
//   undeclared-dependency  a project imports a workspace package that its package.json does not declare
//   dependency-spec      a workspace dependency that is not "*", or a file:/link:/workspace:/portal:/path spec
//   deep-import          an import of another project's subpath that its package.json `exports` does not export
//   outside-project      a relative, absolute or file: path (import, CSS @import/url(), HTML src/href,
//                        new URL(..., import.meta.url)) that leaves the project folder
//   non-literal-import   import(), require(), require.resolve() or import.meta.resolve() with a computed specifier
//   unsafe-loader        createRequire, require used as a value, eval() or Function(): imports that cannot be checked
//   url-import           a JS import of an http:, https:, data: or blob: URL
//   unknown-import-map   a #specifier that is not in the project's package.json `imports`
//   package-entry        an exports/imports/main/module/browser/types/bin target outside the project
//   tsconfig             a ts/jsconfig that maps paths, sets baseUrl/rootDirs/outDir/include/references outside the
//                        project, extends something it may not, or cannot be parsed; root configs may not map paths
//   symlink              a symbolic link inside a project, or a project folder that is a link
//   input                a file too large, too many files or too deep a tree to check (fails closed)
//
// The scan is linear in the size of the input: a hand-written tokenizer, and a bounded regular-expression
// backstop that catches literal specifiers the tokenizer might miss after a mis-parse. See docs/monorepo.md
// for what this check does not see.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 50_000;
export const MAX_DEPTH = 40;
const SCRIPT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts']);
const STYLE_EXT = new Set(['.css', '.scss']);
const MARKUP_EXT = new Set(['.html', '.htm', '.svg']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.turbo', 'coverage']);
const TYPES = new Set(['product', 'shared']);
const TYPE_FOLDER = { product: 'products', shared: 'packages' };
const SCOPE_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const CONFIG_RE = /^[tj]sconfig(?:\.[\w.-]+)?\.json$/;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const ENTRY_FIELDS = ['exports', 'main', 'module', 'browser', 'types', 'typings', 'bin'];
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

const toPosix = p => p.split(sep).join('/');

// ---------------------------------------------------------------------------------------------------------
// Tokenizer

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
  const prevSignificant = () => tokens[tokens.length - 1];
  const regexAllowed = () => {
    const p = prevSignificant();
    if (!p) return true;
    if (p.t === 'id') return REGEX_AFTER_WORD.has(p.v);
    if (p.t === 'punc') return !(p.v === ')' || p.v === ']' || p.v === '}');
    return false;
  };
  // Reads template characters from i (just after ` or a closing }) to the closing backtick or the next ${.
  const readTemplate = startLine => {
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
    return { text, open: false, line: startLine };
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
          v += unescapeChar(src, i);
          i += escapeLength(src, i);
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
      const part = readTemplate(start);
      tokens.push({ t: 'tpl', v: part.text, line: start, dynamic: part.open });
      if (part.open) braceStack.push(depth);
      continue;
    }
    if (c === '}' && braceStack.length && braceStack[braceStack.length - 1] === depth) {
      // End of a ${...} expression: continue the template.
      braceStack.pop();
      i++;
      const part = readTemplate(line);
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
function identEscape(src, i) {
  // \uXXXX or \u{X...}
  if (src[i + 2] === '{') {
    const end = src.indexOf('}', i + 3);
    if (end > 0 && end - i < 12) {
      const code = Number.parseInt(src.slice(i + 3, end), 16);
      if (Number.isFinite(code) && code <= 0x10ffff) return { ch: String.fromCodePoint(code), len: end - i + 1 };
    }
    return { ch: '\\', len: 1 };
  }
  const hex = src.slice(i + 2, i + 6);
  if (/^[0-9a-fA-F]{4}$/.test(hex)) return { ch: String.fromCharCode(Number.parseInt(hex, 16)), len: 6 };
  return { ch: '\\', len: 1 };
}
function escapeLength(src, i) {
  const e = src[i + 1];
  if (e === 'u') return src[i + 2] === '{' ? Math.max(2, Math.min(src.indexOf('}', i) - i + 1, 12)) : 6;
  if (e === 'x') return 4;
  return 2;
}
function unescapeChar(src, i) {
  const e = src[i + 1];
  if (e === 'u' || e === 'x') {
    const hex = e === 'x' ? src.slice(i + 2, i + 4) : src[i + 2] === '{' ? src.slice(i + 3, src.indexOf('}', i)) : src.slice(i + 2, i + 6);
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }
  return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[e] ?? e;
}

// ---------------------------------------------------------------------------------------------------------
// Specifier extraction

/**
 * Finds module specifiers in a script. Returns { specs: [{ spec, line, kind }], problems: [{ line, rule, message }] }.
 * kind is 'import' for module specifiers and 'url' for new URL(spec, import.meta.url).
 */
export function scriptSpecifiers(src) {
  const tokens = tokenize(src);
  const specs = [];
  const problems = [];
  const at = k => tokens[k] || { t: 'eof', v: '' };
  const literal = tok => (tok.t === 'str' || (tok.t === 'tpl' && !tok.dynamic) ? tok.v : null);
  // Reads the first call argument at index k (just after the opening parenthesis).
  const firstArg = k => {
    const tok = at(k);
    const v = literal(tok);
    const next = at(k + 1);
    if (v !== null && next.t === 'punc' && (next.v === ')' || next.v === ',')) return v;
    return null;
  };
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t !== 'id') continue;
    const prev = at(k - 1);
    const next = at(k + 1);
    const afterDot = prev.t === 'punc' && prev.v === '.';
    if (tok.v === 'from' && (next.t === 'str')) {
      specs.push({ spec: next.v, line: next.line, kind: 'import' });
    } else if (tok.v === 'import' && !afterDot) {
      if (next.t === 'str') specs.push({ spec: next.v, line: next.line, kind: 'import' });
      else if (next.t === 'punc' && next.v === '(') {
        const v = firstArg(k + 2);
        if (v === null) problems.push({ line: tok.line, rule: 'non-literal-import', message: 'import() with a computed specifier cannot be checked' });
        else specs.push({ spec: v, line: tok.line, kind: 'import' });
      } else if (next.t === 'punc' && next.v === '.' && at(k + 2).v === 'meta' && at(k + 3).v === '.' && at(k + 4).v === 'resolve' && at(k + 5).v === '(') {
        const v = firstArg(k + 6);
        if (v === null) problems.push({ line: tok.line, rule: 'non-literal-import', message: 'import.meta.resolve() with a computed specifier cannot be checked' });
        else specs.push({ spec: v, line: tok.line, kind: 'import' });
      }
    } else if (tok.v === 'require') {
      if (next.t === 'punc' && next.v === '(') {
        const v = firstArg(k + 2);
        if (v === null) problems.push({ line: tok.line, rule: 'non-literal-import', message: 'require() with a computed specifier cannot be checked' });
        else specs.push({ spec: v, line: tok.line, kind: 'import' });
      } else if (next.t === 'punc' && next.v === '.' && at(k + 2).v === 'resolve' && at(k + 3).v === '(') {
        const v = firstArg(k + 4);
        if (v === null) problems.push({ line: tok.line, rule: 'non-literal-import', message: 'require.resolve() with a computed specifier cannot be checked' });
        else specs.push({ spec: v, line: tok.line, kind: 'import' });
      } else if (!afterDot && !(next.t === 'punc' && next.v === ':')) {
        // `const r = require; r(x)` or passing require around: the import behind it cannot be checked.
        problems.push({ line: tok.line, rule: 'unsafe-loader', message: 'require used as a value; call require("...") with a literal instead' });
      }
    } else if (tok.v === 'createRequire') {
      problems.push({ line: tok.line, rule: 'unsafe-loader', message: 'createRequire makes imports that cannot be checked' });
    } else if (tok.v === 'eval' && !afterDot && next.t === 'punc' && next.v === '(') {
      problems.push({ line: tok.line, rule: 'unsafe-loader', message: 'eval() can import anything; it cannot be checked' });
    } else if (tok.v === 'Function' && !afterDot && ((next.t === 'punc' && next.v === '(') || (prev.t === 'id' && prev.v === 'new'))) {
      problems.push({ line: tok.line, rule: 'unsafe-loader', message: 'Function() can import anything; it cannot be checked' });
    } else if (tok.v === 'URL' && prev.t === 'id' && prev.v === 'new' && next.t === 'punc' && next.v === '(') {
      const v = literal(at(k + 2));
      const comma = at(k + 3);
      if (v !== null && comma.t === 'punc' && comma.v === ',' && at(k + 4).v === 'import' && at(k + 5).v === '.' && at(k + 6).v === 'meta') {
        specs.push({ spec: v, line: tok.line, kind: 'url' });
      }
    }
  }
  // Backstop for literal specifiers a mis-parse could hide. Bounded repetitions keep it linear.
  const lines = lineStarts(src);
  for (const re of [/\b(?:import|require)\s{0,64}\(\s{0,64}(['"`])([^'"`\n]{0,512})\1/g, /\bfrom\s{0,64}(['"])([^'"\n]{0,512})\1/g]) {
    for (const m of src.matchAll(re)) {
      const spec = m[2];
      const line = lineOf(lines, m.index);
      if (m[1] === '`' && spec.includes('${')) continue;
      if (!specs.some(s => s.spec === spec && s.kind === 'import')) specs.push({ spec, line, kind: 'import' });
    }
  }
  return { specs, problems };
}

/** CSS @import and url() references. */
export function styleSpecifiers(src) {
  const specs = [];
  const lines = lineStarts(src);
  for (const m of src.matchAll(/@import\s{0,64}(?:url\(\s{0,64})?(['"]?)([^'"()\s;]{1,2048})\1/gi)) specs.push({ spec: m[2], line: lineOf(lines, m.index), kind: 'asset' });
  for (const m of src.matchAll(/url\(\s{0,64}(['"]?)([^'"()\s]{1,2048})\1\s{0,64}\)/gi)) specs.push({ spec: m[2], line: lineOf(lines, m.index), kind: 'asset' });
  return specs;
}

/** HTML/SVG src, href and xlink:href references, plus module specifiers in inline scripts. */
export function markupSpecifiers(src) {
  const specs = [];
  const problems = [];
  const lines = lineStarts(src);
  for (const m of src.matchAll(/\b(?:src|href|xlink:href)\s{0,64}=\s{0,64}(["'])([^"'<>]{0,2048})\1/gi)) specs.push({ spec: m[2], line: lineOf(lines, m.index), kind: 'asset' });
  const lower = src.toLowerCase();
  let from = 0;
  while (true) {
    const open = lower.indexOf('<script', from);
    if (open < 0) break;
    const bodyStart = lower.indexOf('>', open);
    if (bodyStart < 0) break;
    const close = lower.indexOf('</script', bodyStart);
    const end = close < 0 ? src.length : close;
    const offset = lineOf(lines, bodyStart) - 1;
    const inner = scriptSpecifiers(src.slice(bodyStart + 1, end));
    for (const s of inner.specs) specs.push({ ...s, line: s.line + offset });
    for (const p of inner.problems) problems.push({ ...p, line: p.line + offset });
    from = end + 1;
  }
  return { specs, problems };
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
  const byName = new Map();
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
    if (byName.has(name)) { problems.push({ file, line: 1, rule: 'tag', message: `package name ${name} is also used by ${byName.get(name).dir}` }); continue; }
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
    byName.set(name, project);
    projects.push(project);
  }
  return { projects, problems };
}

// ---------------------------------------------------------------------------------------------------------
// Rules

function edgeProblem(from, to) {
  if (!from.type || !to.type || from === to) return null;
  if (to.type === 'product') {
    return from.type === 'product'
      ? { rule: 'product-to-product', message: `product ${from.name} must not use product ${to.name}; move shared code to a package in packages/` }
      : { rule: 'shared-to-product', message: `shared package ${from.name} must not use product ${to.name}` };
  }
  return null;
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

function within(projectAbs, targetAbs) {
  const rel = relative(projectAbs, targetAbs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Checks one specifier found in `file` (absolute) of `project`. Returns a problem or null. */
function checkSpecifier(ctx, project, fileAbs, { spec, kind }) {
  const projectAbs = join(ctx.root, project.dir);
  if (kind === 'asset') {
    // CSS and markup references: only relative paths can reach another project's files.
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(spec) || spec.includes('${') || spec.includes('{{')) return null;
    const target = resolve(dirname(fileAbs), decodeSafe(spec.split(/[?#]/)[0]));
    return within(projectAbs, target) ? null : { rule: 'outside-project', message: `${spec} leaves ${project.dir}; use the other package's exports` };
  }
  if (kind === 'url') {
    if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith('//')) return null;
    const target = resolve(dirname(fileAbs), decodeSafe(spec));
    return within(projectAbs, target) ? null : { rule: 'outside-project', message: `new URL(${JSON.stringify(spec)}, import.meta.url) leaves ${project.dir}` };
  }
  if (spec.startsWith('node:')) return null;
  if (/^(?:https?|data|blob):/i.test(spec)) return { rule: 'url-import', message: `import of ${spec.slice(0, 40)} is not allowed` };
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

function decodeSafe(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function checkBare(ctx, project, spec) {
  const parts = splitBare(spec);
  if (!parts) return null;
  const target = ctx.byName.get(parts.name);
  if (!target) return null; // a registry package (the dependency policy covers those)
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

/** Checks package.json dependency maps and entry targets of one project. */
function checkPackageJson(ctx, project) {
  const out = [];
  const file = `${project.dir}/package.json`;
  const pkg = project.pkg;
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, spec] of Object.entries(deps)) {
      const target = ctx.byName.get(name);
      if (typeof spec === 'string' && /^(?:file:|link:|workspace:|portal:|\.{0,2}\/|~\/|[A-Za-z]:[\\/])/.test(spec)) {
        out.push({ file, line: 1, rule: 'dependency-spec', message: `${field}.${name}: ${spec} points at a folder; depend on workspaces by name with "*"` });
      }
      if (typeof spec === 'string' && spec.startsWith('npm:')) {
        const aliased = spec.slice(4).replace(/@[^@/]*$/, '');
        if (ctx.byName.has(aliased)) out.push({ file, line: 1, rule: 'dependency-spec', message: `${field}.${name} aliases the workspace ${aliased}` });
      }
      if (!target || target === project) continue;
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
  return out;
}

/** Strips // and block comments and trailing commas from JSON with comments (tsconfig). Linear. */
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

function checkTsconfig(ctx, project, fileAbs) {
  const file = toPosix(relative(ctx.root, fileAbs));
  const out = [];
  const add = message => out.push({ file, line: 1, rule: 'tsconfig', message });
  let cfg;
  try { cfg = parseJsonc(readFileSync(fileAbs, 'utf8')); } catch {
    add('cannot be parsed, so its path mappings cannot be checked');
    return out;
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { add('is not an object'); return out; }
  const dir = dirname(fileAbs);
  const opts = cfg.compilerOptions && typeof cfg.compilerOptions === 'object' ? cfg.compilerOptions : {};
  if (!project) {
    // Root configs are shared bases: no path mappings that could reach into a project.
    for (const key of ['paths', 'baseUrl', 'rootDirs']) if (opts[key] !== undefined) add(`a root config must not set compilerOptions.${key}; set it in the project's own config`);
    return out;
  }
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
  for (const ext of typeof cfg.extends === 'string' ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : []) {
    if (typeof ext !== 'string') { add('extends must be a string'); continue; }
    if (ext.startsWith('.') || isAbsolute(ext)) {
      const target = resolve(dir, ext);
      // Inside the project, or a base config at the repository root (checked as a root config).
      if (!within(projectAbs, target) && dirname(target) !== ctx.root) add(`extends ${ext} must stay in ${project.dir} or name a config at the repository root`);
    } else {
      const problem = checkBare(ctx, project, ext);
      if (problem) out.push({ file, line: 1, ...problem });
    }
  }
  return out;
}

/** Walks a project folder without following links. Returns { files, problems }. */
function walkProject(ctx, project) {
  const files = [];
  const problems = [];
  const stack = [[join(ctx.root, project.dir), 0]];
  while (stack.length) {
    const [dir, level] = stack.pop();
    if (level > MAX_DEPTH) { problems.push({ file: toPosix(relative(ctx.root, dir)), line: 1, rule: 'input', message: `more than ${MAX_DEPTH} folder levels` }); continue; }
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      if (e.isSymbolicLink()) {
        problems.push({ file: toPosix(relative(ctx.root, abs)), line: 1, rule: 'symlink', message: 'symbolic links are not allowed inside a project; they can point into another project' });
      } else if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push([abs, level + 1]);
      } else if (e.isFile()) {
        if (++ctx.fileCount > MAX_FILES) throw new Error(`more than ${MAX_FILES} files to check`);
        files.push(abs);
      }
    }
  }
  return { files: files.sort(), problems };
}

/** Runs every rule. Returns { projects, problems } with problems sorted by file and line. */
export function checkRepo(root) {
  const absRoot = resolve(root);
  const { projects, problems } = loadProjects(absRoot);
  const ctx = { root: absRoot, byName: new Map(projects.map(p => [p.name, p])), fileCount: 0 };
  for (const name of readdirSync(absRoot)) {
    if (CONFIG_RE.test(name)) problems.push(...checkTsconfig(ctx, null, join(absRoot, name)));
  }
  for (const project of projects) {
    problems.push(...checkPackageJson(ctx, project));
    const walked = walkProject(ctx, project);
    problems.push(...walked.problems);
    for (const fileAbs of walked.files) {
      const file = toPosix(relative(absRoot, fileAbs));
      const name = basename(fileAbs);
      const ext = extname(name).toLowerCase();
      if (CONFIG_RE.test(name)) { problems.push(...checkTsconfig(ctx, project, fileAbs)); continue; }
      if (!SCRIPT_EXT.has(ext) && !STYLE_EXT.has(ext) && !MARKUP_EXT.has(ext)) continue;
      if (lstatSync(fileAbs).size > MAX_FILE_BYTES) { problems.push({ file, line: 1, rule: 'input', message: `larger than ${MAX_FILE_BYTES} bytes; too large to check` }); continue; }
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
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
