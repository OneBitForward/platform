// Guards the Turborepo setup: local cache only, no telemetry, no network features, and every run through
// tools/run-tasks.mjs. These tests read the committed files; they fail if a change ever enables remote caching.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, it } from 'node:test';
import { listWorkspaces, parseJsonc, SCRIPT_EXT, turboConfigProblems } from '../boundaries.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');
const json = path => parseJsonc(read(path));
const { dirs } = listWorkspaces(ROOT);
const turboFiles = ['', ...dirs.map(d => `${d}/`)].flatMap(d => [`${d}turbo.json`, `${d}turbo.jsonc`]).filter(p => existsSync(join(ROOT, p)));
const REMOTE_KEYS = ['teamId', 'teamSlug', 'apiUrl', 'loginUrl', 'signature', 'preflight', 'token', 'timeout', 'uploadTimeout'];
// Strings that would point turbo at a remote cache or another network service.
const FORBIDDEN = /TURBO_(?:TOKEN|TEAM|TEAMID|API|LOGIN|REMOTE_[A-Z_]*|PREFLIGHT|SIGNATURE|CACHE\b|EXPERIMENTAL_OTEL[A-Z_]*)|--remote-only|--remote-cache|remote:r|remote:w|experimental-otel|vercel\.com|turborepo\.com\/api|turbo (?:login|link)\b/i;

function keysDeep(value, out = []) {
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.push(k); keysDeep(v, out); }
  return out;
}

describe('turbo config: local only', () => {
  const turbo = json('turbo.json');
  it('disables the remote cache and names no team, token or API', () => {
    assert.deepEqual(turbo.remoteCache, { enabled: false });
    for (const file of turboFiles) {
      const keys = keysDeep(json(file));
      for (const k of REMOTE_KEYS) assert.ok(!keys.includes(k), `${file} sets ${k}`);
      if (file !== 'turbo.json') assert.ok(!keys.includes('remoteCache'), `${file} must not override remoteCache`);
    }
  });
  it('passes the boundary check turbo-config rule, which enforces the same in every pull request', () => {
    for (const file of turboFiles) assert.deepEqual(turboConfigProblems(json(file), !file.includes('/')), [], file);
    for (const file of ['package.json', ...dirs.map(d => `${d}/package.json`)]) assert.equal(Object.hasOwn(json(file), 'turbo'), false, file);
    assert.equal(existsSync(join(ROOT, 'turbo.jsonc')), false, 'keep one root config: turbo.json');
  });
  it('turns off the update notifier and agent file edits, and opts into no future or experimental flags', () => {
    assert.equal(turbo.noUpdateNotifier, true);
    assert.equal(turbo.agentGuidance, false);
    for (const file of turboFiles) {
      const keys = keysDeep(json(file));
      assert.ok(!keys.some(k => /^futureFlags$|experimental|otel|^setup$|^boundaries$|^daemon$/i.test(k)), `${file} uses a future, experimental or network feature`);
    }
  });
  it('keeps the cache inside the repository, in a git-ignored folder, in strict env mode', () => {
    assert.equal(turbo.cacheDir, '.turbo/cache');
    assert.match(read('.gitignore'), /^\.turbo\/$/m);
    assert.equal(turbo.envMode, 'strict');
    assert.deepEqual(turbo.globalPassThroughEnv ?? [], []);
  });
  it('has no linked remote cache (turbo link writes .turbo/config.json)', () => {
    const config = join(ROOT, '.turbo', 'config.json');
    if (existsSync(config)) {
      const keys = keysDeep(JSON.parse(readFileSync(config, 'utf8')));
      assert.ok(!keys.some(k => /team|token|api/i.test(k)), '.turbo/config.json links a remote cache; delete it');
    }
  });
  it('keys the cache on the lockfile, Node, npm and tool versions', () => {
    for (const f of ['package-lock.json', '.nvmrc', '.npmrc', 'turbo.json', 'tools/run-tasks.mjs']) assert.ok(turbo.globalDependencies.includes(f), f);
    assert.ok(turbo.globalEnv.includes('STUDIO_TOOL_VERSIONS'));
  });
  it('never caches the design system --check, so a stale dist/ is never hidden', () => {
    assert.equal(turbo.tasks.check.cache, false);
    assert.ok(turbo.tasks.test.dependsOn.includes('check') && turbo.tasks.test.dependsOn.includes('^check'));
    assert.ok(turbo.tasks.build.dependsOn.includes('^check') && turbo.tasks.lint.dependsOn.includes('^check'));
    const ds = json('packages/design-system/turbo.json');
    assert.deepEqual(ds.extends, ['//']);
    assert.deepEqual(ds.tasks.build.outputs.sort(), ['demo/foundations.css', 'demo/index.html', 'dist/**']);
    assert.equal(ds.tasks.check, undefined, 'the package must not re-enable caching for check');
  });
  it('declares no outputs for tasks that must not write', () => {
    for (const task of ['lint', 'test']) assert.deepEqual(turbo.tasks[task].outputs, [], task);
  });
});

describe('repository files: no remote-cache or network settings', () => {
  it('no committed config names a turbo token, team, API, remote cache or OpenTelemetry export', () => {
    const files = ['package.json', '.npmrc', ...turboFiles, ...dirs.map(d => `${d}/package.json`)];
    const wf = join(ROOT, '.github', 'workflows');
    if (existsSync(wf)) for (const f of readdirSync(wf)) files.push(`.github/workflows/${f}`);
    for (const file of files) assert.doesNotMatch(read(file), FORBIDDEN, file);
  });
  it('every root script that runs turbo goes through tools/run-tasks.mjs', () => {
    const { scripts } = json('package.json');
    for (const [name, cmd] of Object.entries(scripts)) {
      assert.doesNotMatch(cmd, /(?:^|[\s&|;(])(?:npx\s+)?turbo\b/, `${name} calls turbo directly`);
    }
    for (const task of ['test', 'lint', 'build']) assert.equal(scripts[`affected:${task}`], `node tools/run-tasks.mjs ${task} --affected`);
  });
  it('pins turbo exactly and declares the package manager', () => {
    const pkg = json('package.json');
    assert.deepEqual(pkg.devDependencies, { turbo: '2.11.14' });
    assert.match(pkg.packageManager, /^npm@\d+\.\d+\.\d+$/);
  });
  it('keeps the CI scripts the studio workflows call', () => {
    const { scripts } = json('package.json');
    assert.match(scripts['test:ci'], /^node tools\/boundaries\.mjs && /);
    assert.match(scripts['test:ci'], /--test-reporter=lcov --test-reporter-destination=coverage\/lcov\.info$/);
    assert.match(scripts['test:ci'], /--test-coverage-include="tools\/\*\*\/\*\.mjs"/);
    assert.match(scripts['test:ci'], /--test-coverage-exclude="products\/\*\/prototype\/\*\*"/);
    assert.equal(scripts['tasks:build:release'], 'node tools/run-tasks.mjs build --force');
    assert.match(scripts.test, /npm run boundaries/);
  });
});

describe('coverage include list', () => {
  it('covers every source type the boundary check reads, so no product code escapes the coverage gates', () => {
    const { scripts } = json('package.json');
    const m = /--test-coverage-include="products\/\*\*\/\*\.\{([a-z,]+)\}"/.exec(scripts['test:ci']);
    assert.ok(m, 'products include pattern not found');
    const covered = new Set(m[1].split(',').map(e => `.${e}`));
    for (const ext of SCRIPT_EXT) assert.ok(covered.has(ext), `${ext} is read by the boundary check but not in the products coverage include`);
    // And every tracked file type under products/ that holds code.
    let tracked = [];
    try { tracked = execFileSync('git', ['ls-files', '-z', '--', 'products'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean); } catch { /* not a git checkout */ }
    for (const file of tracked) {
      const ext = extname(file).toLowerCase();
      if (SCRIPT_EXT.has(ext) && !/\/prototype\//.test(file)) assert.ok(covered.has(ext), `${file}: ${ext} is not in the coverage include`);
    }
  });
  it('ignores the generator lock file', () => {
    assert.match(read('.gitignore'), /^package-lock\.json\.new-product\.lock$/m);
  });
});
