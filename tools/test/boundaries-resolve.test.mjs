// package.json `exports` and `imports` resolution (review round 2, D): the check must agree with Node's own
// resolver on pattern precedence, conditions and null targets. Every case is also asked of Node.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { importMapHas, isExported, REQUIRE_CONDITIONS } from '../boundaries.mjs';
import { cleanup, track } from './helpers.mjs';

after(cleanup);

const PROBE = join(import.meta.dirname, '..', 'test-fixtures', 'resolve-probe.cjs');

/** Runs the probe from `dir` and returns, per case, whether Node resolved the specifier (a missing file counts). */
function askNode(dir, cases) {
  copyFileSync(PROBE, join(dir, 'probe.cjs'));
  const file = join(dir, 'cases.json');
  writeFileSync(file, JSON.stringify(cases));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  const out = JSON.parse(execFileSync(process.execPath, [join(dir, 'probe.cjs'), file], { cwd: dir, env, encoding: 'utf8', timeout: 30_000 }));
  return out.map(code => code === 'ok' || code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND');
}

// [exports, subpath, expected for import, expected for require]
const EXPORTS = [
  [{ './a/*': './a/*.mjs', './a/b/*': null }, './a/b/c', false, false],
  [{ './a/*': './a/*.mjs', './a/b/*': null }, './a/x', true, true],
  [{ './*': './*.mjs', './x/*.js': './y/*.js' }, './x/z.js', true, true],
  [{ './a*': './a*.mjs', './ab*': null }, './abc', false, false],
  [{ './a*': './a*.mjs', './ab*': null }, './ac', true, true],
  [{ './x/*': './x/*.mjs', './x/*/y': null }, './x/a/y', false, false],
  [{ './x/*': './x/*.mjs', './x/*/y': null }, './x/a', true, true],
  [{ './a': null, './*': './*.mjs' }, './a', false, false],
  [{ './a': null, './*': './*.mjs' }, './b', true, true],
  [{ './a.js': './a.js', './*.js': null }, './a.js', true, true],
  [{ '.': { import: null, default: './a.mjs' } }, '.', false, true],
  [{ '.': { node: { import: './n.mjs' }, default: './d.mjs' } }, '.', true, true],
  [{ '.': { browser: './b.mjs' } }, '.', false, false],
  [{ '.': { require: './a.cjs' } }, '.', false, true],
  [{ '.': { 'module-sync': './m.mjs', default: null } }, '.', true, true],
  [{ '.': ['./a.mjs', './b.mjs'] }, '.', true, true],
  [{ '.': [null] }, '.', false, false],
  [{ '.': '../x.mjs' }, '.', false, false],
  [{ '.': './a.mjs', import: './b.mjs' }, '.', false, false],
  [{ import: './a.mjs', require: './a.cjs' }, '.', true, true],
  [{ import: './a.mjs', require: './a.cjs' }, './a.mjs', false, false],
  [{ './x': { default: { import: null } } }, './x', false, false],
  [{ './*': './*' }, './node_modules/x', false, false],
  [{ './x/*': './x/*.mjs' }, './x/', false, false],
  [{}, '.', false, false],
  ['./a.mjs', '.', true, true],
  ['./a.mjs', './a.mjs', false, false],
];

describe('exports resolution agrees with Node (D)', () => {
  it('pattern precedence, exact keys, conditions and null targets', () => {
    const dir = track(mkdtempSync(join(tmpdir(), 'platform-resolve-')));
    const cases = [];
    EXPORTS.forEach(([exports], i) => {
      mkdirSync(join(dir, 'node_modules', `p${i}`), { recursive: true });
      writeFileSync(join(dir, 'node_modules', `p${i}`, 'package.json'), JSON.stringify({ name: `p${i}`, exports }));
    });
    for (const [i, [, subpath]] of EXPORTS.entries()) {
      const spec = subpath === '.' ? `p${i}` : `p${i}/${subpath.slice(2)}`;
      cases.push({ spec, mode: 'import' }, { spec, mode: 'require' });
    }
    const node = askNode(dir, cases);
    for (const [i, [exports, subpath, wantImport, wantRequire]] of EXPORTS.entries()) {
      const label = `${JSON.stringify(exports)} ${subpath}`;
      assert.equal(isExported({ exports }, subpath), wantImport, `import ${label}`);
      assert.equal(isExported({ exports }, subpath, REQUIRE_CONDITIONS), wantRequire, `require ${label}`);
      assert.equal(node[2 * i], wantImport, `Node import ${label}`);
      assert.equal(node[2 * i + 1], wantRequire, `Node require ${label}`);
    }
  });
  it('without exports only the root is public (stricter than Node, on purpose)', () => {
    assert.equal(isExported({}, '.'), true);
    assert.equal(isExported({}, './x.mjs'), false);
    assert.equal(isExported({ exports: 3 }, '.'), false);
  });
});

// [imports, specifier, expected for import, expected for require]
const IMPORTS = [
  [{ '#a': null, '#*': './x/*.mjs' }, '#a', false, false],
  [{ '#a': null, '#*': './x/*.mjs' }, '#b', true, true],
  [{ '#x/*': './x/*.mjs', '#x/y/*': null }, '#x/y/z', false, false],
  [{ '#x/*': './x/*.mjs', '#x/y/*': null }, '#x/q', true, true],
  [{ '#c': { import: './c.mjs', require: null } }, '#c', true, false],
  [{ '#p': 'dep' }, '#p', true, true],
  [{ '#p': '../dep/index.js' }, '#p', false, false],
  [{ '#q': './q.mjs' }, '#r', false, false],
];

describe('imports resolution agrees with Node (D)', () => {
  it('an exact null wins over patterns; conditions apply; package targets resolve', () => {
    const dir = track(mkdtempSync(join(tmpdir(), 'platform-imports-')));
    mkdirSync(join(dir, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'dep', 'package.json'), JSON.stringify({ name: 'dep', main: 'index.js' }));
    writeFileSync(join(dir, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
    for (const [i, [imports, spec, wantImport, wantRequire]] of IMPORTS.entries()) {
      const pkgDir = join(dir, `i${i}`);
      mkdirSync(pkgDir);
      writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: `i${i}`, imports }));
      const [nodeImport, nodeRequire] = askNode(pkgDir, [{ spec, mode: 'import' }, { spec, mode: 'require' }]);
      const label = `${JSON.stringify(imports)} ${spec}`;
      assert.equal(importMapHas({ imports }, spec), wantImport, `import ${label}`);
      assert.equal(importMapHas({ imports }, spec, REQUIRE_CONDITIONS), wantRequire, `require ${label}`);
      assert.equal(nodeImport, wantImport, `Node import ${label}`);
      assert.equal(nodeRequire, wantRequire, `Node require ${label}`);
    }
    assert.equal(importMapHas({ imports: ['#a'] }, '#a'), false);
    assert.equal(importMapHas({ imports: { '#': './x.mjs' } }, '#'), false);
  });
});
