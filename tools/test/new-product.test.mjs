import assert from 'node:assert/strict';
import { spawn as spawnAsync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkRepo } from '../boundaries.mjs';
import { acquireLock, addToLockfile, LOCK_NAME, main, nameError, productFiles, RESERVED, writeLockfile } from '../new-product.mjs';
import { cleanup, track } from './helpers.mjs';

const REPO = join(import.meta.dirname, '..', '..');
after(cleanup);

/** A copy of the repository's files that matter to the generator (no node_modules, no git). */
function copyRepo() {
  const root = track(mkdtempSync(join(tmpdir(), 'platform-gen-')));
  for (const path of ['package.json', 'package-lock.json', '.npmrc', '.nvmrc', 'turbo.json', 'tools', 'products', 'packages/design-system']) {
    cpSync(join(REPO, path), join(root, path), { recursive: true, filter: src => !src.includes(`${'/'}node_modules`) && !src.includes('/.turbo') });
  }
  // Resolve @onebitforward/design-system from the copy, as npm's workspace link would.
  mkdirSync(join(root, 'node_modules/@onebitforward'), { recursive: true });
  symlinkSync(join(root, 'packages/design-system'), join(root, 'node_modules/@onebitforward/design-system'));
  return root;
}

const quiet = { log: () => {}, error: () => {} };

describe('new-product: names', () => {
  it('accepts lower-case names of 2 to 32 characters', () => {
    for (const name of ['ab', 'meals', 'reminders-2', 'a1', 'x'.repeat(32), 'my-product']) assert.equal(nameError(name), null, name);
  });
  it('refuses everything else, including path and injection tricks', () => {
    const bad = ['', 'a', 'x'.repeat(33), 'Meals', '1abc', '-ab', 'ab-', 'a--b', 'xn--abc', 'a_b', 'a.b', 'a/b', '../ab', '..', '.', 'ab/../cd', 'a b', 'ab\n', 'ab\0', 'аpp' /* Cyrillic a */, 'ab;rm', '$(id)', 'ab\\cd', '%2e%2e', 'www', 'api', null, 42, undefined];
    for (const name of bad) assert.notEqual(nameError(name), null, JSON.stringify(name));
    for (const name of RESERVED) assert.match(nameError(name), /reserved/, name);
    assert.ok(Object.isFrozen(RESERVED) && RESERVED.includes('ds'), 'ds is the prototype asset path');
  });
});

describe('new-product: files', () => {
  it('produces a private product package with exact dependencies, tags and every task', () => {
    const { pkg, files } = productFiles('meals', '@onebitforward');
    assert.equal(pkg.name, '@onebitforward/meals');
    assert.equal(pkg.private, true);
    assert.deepEqual(pkg.studio, { type: 'product', scope: 'meals' });
    assert.deepEqual(Object.keys(pkg.scripts).sort(), ['build', 'check', 'lint', 'test']);
    assert.deepEqual(pkg.dependencies, { '@onebitforward/design-system': '*' });
    assert.deepEqual(files.map(([f]) => f), ['package.json', 'README.md', 'src/domain/index.mjs', 'src/app/README.md', 'src/worker/README.md', 'prototype/index.html', 'test/domain.test.mjs']);
    assert.equal(pkg.exports['.'], './src/domain/index.mjs');
    const readme = files.find(([f]) => f === 'README.md')[1];
    assert.match(readme, /`meals\.onebitforward\.com`/);
    assert.match(readme, /Accent:\*\* TODO/);
    assert.match(readme, /Character:\*\* TODO/);
    assert.match(readme, /`src\/domain\/`/);
    assert.match(readme, /absolute paths in the prototype may only be `\/ds\/<file>`/);
    assert.match(readme, /npm install --workspace @onebitforward\/meals --save-exact --ignore-scripts/);
    const proto = files.find(([f]) => f === 'prototype/index.html')[1];
    assert.match(proto, /href="\/ds\/design-system\.css"/);
  });
  it('adds the workspace to the lockfile in npm order and refuses duplicates', () => {
    const lock = { lockfileVersion: 3, packages: { '': { name: 'r' }, 'node_modules/@onebitforward/design-system': { resolved: 'packages/design-system', link: true }, 'node_modules/zzz': {}, 'packages/design-system': {} } };
    const { pkg } = productFiles('meals', '@onebitforward');
    const out = addToLockfile(lock, 'meals', pkg);
    assert.deepEqual(Object.keys(out.packages), ['', 'node_modules/@onebitforward/design-system', 'node_modules/@onebitforward/meals', 'node_modules/zzz', 'packages/design-system', 'products/meals']);
    assert.throws(() => addToLockfile(out, 'meals', pkg), /already has/);
    assert.throws(() => addToLockfile({ lockfileVersion: 2, packages: {} }, 'meals', pkg), /lockfileVersion 3/);
    assert.throws(() => addToLockfile(null, 'meals', pkg), /lockfileVersion 3/);
    assert.throws(() => addToLockfile({ lockfileVersion: 3, packages: { '': {} } }, 'meals', pkg), /no @onebitforward\/design-system/);
  });
  it('takes the scope it is given (the root package.json scope), never a second copy', () => {
    const { pkg, files } = productFiles('meals', '@acme');
    assert.equal(pkg.name, '@acme/meals');
    assert.deepEqual(pkg.dependencies, { '@acme/design-system': '*' });
    assert.match(pkg.scripts.lint, /import\('@acme\/design-system\/validate'\)/);
    assert.doesNotMatch(files.map(([, c]) => c).join('\n'), /@onebitforward/);
    for (const scope of [undefined, '', 'acme']) assert.throws(() => productFiles('meals', scope), /needs the repository scope/);
  });
});

describe('new-product: the root package.json scope', () => {
  it('refuses to run without a scoped root name, and refuses the root name itself', () => {
    const root = copyRepo();
    const errors = [];
    assert.equal(main(['platform'], { root, ...quiet, error: m => errors.push(m) }), 2, 'the root is @onebitforward/platform');
    assert.match(errors[0], /root package's name/);
    const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    for (const name of ['onebitforward-platform', '@OneBitForward/platform', undefined]) {
      writeFileSync(join(root, 'package.json'), JSON.stringify({ ...rootPkg, name }));
      assert.equal(main(['meals'], { root, ...quiet, error: m => errors.push(m) }), 2, String(name));
      assert.match(errors.at(-1), /must be @<scope>\/<name>/);
    }
    writeFileSync(join(root, 'package.json'), '{');
    assert.equal(main(['meals'], { root, ...quiet, error: m => errors.push(m) }), 2);
    assert.match(errors.at(-1), /package\.json cannot be read/);
    assert.equal(existsSync(join(root, 'products/meals')), false);
  });
});

describe('new-product: in a copy of the repository', () => {
  let root;
  before(() => {
    root = copyRepo();
  });

  it('creates a product that passes the boundary check, the UI validator, its tasks and its tests', () => {
    const logs = [];
    assert.equal(main(['--', 'demo-app'], { root, log: m => logs.push(m), error: m => assert.fail(m) }), 0);
    assert.match(logs[0], /Created products\/demo-app/);
    const dir = join(root, 'products/demo-app');
    assert.deepEqual(readdirSync(dir).sort(), ['README.md', 'package.json', 'prototype', 'src', 'test']);
    assert.deepEqual(readdirSync(join(dir, 'src')).sort(), ['app', 'domain', 'worker']);
    assert.equal(existsSync(join(root, LOCK_NAME)), false, 'the lock is released');

    assert.deepEqual(checkRepo(root).problems, []);
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
    assert.deepEqual(lock.packages['node_modules/@onebitforward/demo-app'], { resolved: 'products/demo-app', link: true });
    assert.equal(lock.packages['products/demo-app'].name, '@onebitforward/demo-app');

    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // a nested node --test would report to this runner instead of stdout
    const run = (args, cwd) => spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
    const ui = run([join(root, 'packages/design-system/validate.mjs'), 'products'], root);
    assert.equal(ui.status, 0, ui.stdout + ui.stderr);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    // Run each npm script's command the way npm would, from the product folder.
    for (const script of ['build', 'check', 'lint']) {
      const r = spawnSync(pkg.scripts[script], { cwd: dir, shell: true, encoding: 'utf8' });
      assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
    }
    const test = run(['--test'], dir);
    assert.equal(test.status, 0, test.stdout + test.stderr);
    assert.match(test.stdout, /pass 1/);

    // The harness dependency policy, when its script is available (STUDIO_PRODUCT_DEPS=/path/to/lib/product-deps.js).
    if (process.env.STUDIO_PRODUCT_DEPS) {
      const policy = run([process.env.STUDIO_PRODUCT_DEPS, '--policy', root], root);
      assert.equal(policy.status, 0, policy.stdout + policy.stderr);
    }
  });

  it('never overwrites: an existing product, a clashing scope or package name', () => {
    const errors = [];
    assert.equal(main(['demo-app'], { root, log: () => {}, error: m => errors.push(m) }), 2);
    assert.match(errors[0], /already used by products\/demo-app/);
    assert.equal(main(['design-system'], { root, log: () => {}, error: m => errors.push(m) }), 2);
    assert.match(errors[1], /already used by packages\/design-system/);
    mkdirSync(join(root, 'products/stray'));
    writeFileSync(join(root, 'products/stray/keep.txt'), 'mine');
    assert.equal(main(['stray'], { root, log: () => {}, error: m => errors.push(m) }), 2);
    assert.match(errors[2], /already exists/);
    assert.equal(readFileSync(join(root, 'products/stray/keep.txt'), 'utf8'), 'mine');
    symlinkSync(join(root, 'packages'), join(root, 'products/linked'));
    assert.equal(main(['linked'], { root, log: () => {}, error: m => errors.push(m) }), 2);
    rmSync(join(root, 'products/stray'), { recursive: true });
    rmSync(join(root, 'products/linked'));
  });

  it('refuses bad arguments and a bad name', () => {
    const errors = [];
    assert.equal(main([], { root, ...quiet, error: m => errors.push(m) }), 2);
    assert.equal(main(['a', 'b'], { root, ...quiet, error: m => errors.push(m) }), 2);
    assert.equal(main(['../../etc'], { root, ...quiet, error: m => errors.push(m) }), 2);
    assert.match(errors[0], /usage/);
    assert.match(errors[2], /2 to 32 characters/);
    assert.equal(existsSync(join(root, '..', 'etc')), false);
  });

  it('refuses a products folder that is a link or missing', () => {
    const other = copyRepo();
    rmSync(join(other, 'products'), { recursive: true });
    assert.equal(main(['shop'], { root: other, ...quiet }), 2);
    symlinkSync(join(other, 'packages'), join(other, 'products'));
    assert.equal(main(['shop'], { root: other, ...quiet }), 2);
    assert.equal(existsSync(join(other, 'packages/shop')), false);
  });

  it('leaves nothing behind when the lockfile is bad or cannot be written', () => {
    const other = copyRepo();
    writeFileSync(join(other, 'package-lock.json'), '{"lockfileVersion": 2}');
    const errors = [];
    assert.equal(main(['shop'], { root: other, log: () => {}, error: m => errors.push(m) }), 2);
    assert.match(errors[0], /lockfileVersion 3/);
    assert.equal(existsSync(join(other, 'products/shop')), false);

    const third = copyRepo();
    // A leftover temporary file blocks the exclusive write: the product folder is rolled back.
    writeFileSync(join(third, `package-lock.json.${process.pid}.tmp`), 'x');
    const before = readFileSync(join(third, 'package-lock.json'), 'utf8');
    assert.equal(main(['shop'], { root: third, log: () => {}, error: m => errors.push(m) }), 1);
    assert.match(errors[1], /nothing was created/);
    assert.equal(existsSync(join(third, 'products/shop')), false);
    assert.equal(readFileSync(join(third, 'package-lock.json'), 'utf8'), before);
  });

  it('closes and removes a new lock when writing the PID fails', () => {
    const dir = track(mkdtempSync(join(tmpdir(), 'platform-lock-')));
    assert.throws(() => acquireLock(dir, 100, { writePid: () => { throw new Error('disk full'); } }), /disk full/);
    assert.equal(existsSync(join(dir, LOCK_NAME)), false);
    const release = acquireLock(dir, 100);
    release();
  });

  it('removes its temporary lockfile when the rename fails, and keeps one it did not write', () => {
    const dir = track(mkdtempSync(join(tmpdir(), 'platform-lock-')));
    const lockPath = join(dir, 'package-lock.json');
    writeFileSync(lockPath, 'old');
    assert.throws(() => writeLockfile(lockPath, { a: 1 }, { rename: () => { throw new Error('rename failed'); } }), /rename failed/);
    assert.equal(existsSync(`${lockPath}.${process.pid}.tmp`), false);
    assert.equal(readFileSync(lockPath, 'utf8'), 'old');
    writeFileSync(`${lockPath}.${process.pid}.tmp`, 'theirs');
    assert.throws(() => writeLockfile(lockPath, { a: 1 }), /EEXIST/);
    assert.equal(readFileSync(`${lockPath}.${process.pid}.tmp`, 'utf8'), 'theirs');
    rmSync(`${lockPath}.${process.pid}.tmp`);
    assert.throws(() => writeLockfile(lockPath, { a: 1 }, { write: () => { throw new Error('disk full'); } }), /disk full/);
    assert.equal(existsSync(`${lockPath}.${process.pid}.tmp`), false, 'a temporary file this run created is removed when its write fails');
    writeLockfile(join(dir, 'other.json'), { a: 1 });
    assert.equal(readFileSync(join(dir, 'other.json'), 'utf8'), '{\n  "a": 1\n}\n');
  });

  it('waits for the lock, and gives up with a clear message when it is never released', () => {
    const other = copyRepo();
    const release = acquireLock(other);
    const errors = [];
    assert.equal(main(['shop'], { root: other, log: () => {}, error: m => errors.push(m), lockTimeoutMs: 50 }), 2);
    assert.match(errors[0], /held by another run/);
    assert.equal(existsSync(join(other, 'products/shop')), false);
    release();
    assert.equal(main(['shop'], { root: other, ...quiet }), 0);
    assert.throws(() => acquireLock(join(other, 'missing-folder')), /ENOENT/);
  });

  it('concurrent runs in separate processes keep every lockfile entry', async () => {
    const other = copyRepo();
    const names = ['p-one', 'p-two', 'p-three', 'p-four', 'p-five', 'p-six'];
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const codes = await Promise.all(names.map(name => new Promise(res => {
      const child = spawnAsync(process.execPath, [join(other, 'tools/new-product.mjs'), name], { env, stdio: 'ignore' });
      child.on('exit', res);
    })));
    assert.deepEqual(codes, names.map(() => 0));
    const lock = JSON.parse(readFileSync(join(other, 'package-lock.json'), 'utf8'));
    for (const name of names) {
      assert.ok(lock.packages[`products/${name}`], `${name} in the lockfile`);
      assert.ok(lock.packages[`node_modules/@onebitforward/${name}`], `${name} link in the lockfile`);
      assert.ok(existsSync(join(other, 'products', name, 'package.json')));
    }
    assert.deepEqual(checkRepo(other).problems, []);
  });
});
