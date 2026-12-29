import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { main, planAffected, toolVersions, turboArgs, turboEnv } from '../run-tasks.mjs';
import { baseRepo, cleanup, fixture, track } from './helpers.mjs';

after(cleanup);

const SHA = 'a'.repeat(40);

/** A fake git: answers by the first argument; a value of Error throws. */
function fakeGit(answers) {
  return args => {
    const key = args[0] === 'rev-parse' ? `rev-parse ${args[1]}` : args[0];
    const v = answers[key];
    if (v === undefined || v instanceof Error) throw v ?? new Error(`unexpected git ${args.join(' ')}`);
    return v;
  };
}
const healthy = (diff = '', untracked = '') => ({
  'rev-parse --is-shallow-repository': 'false\n',
  'rev-parse --verify': `${SHA}\n`,
  'merge-base': `${SHA}\n`,
  diff,
  'ls-files': untracked,
});

describe('run-tasks: environment', () => {
  it('drops every TURBO_* and VERCEL_* variable and switches telemetry off', () => {
    const env = turboEnv({ PATH: '/bin', TURBO_TOKEN: 't', TURBO_TEAM: 'x', TURBO_API: 'https://x', TURBO_REMOTE_ONLY: '1', TURBO_CACHE: 'remote:rw', turbo_token: 't', VERCEL_ARTIFACTS_TOKEN: 'v', TURBO_TELEMETRY_DISABLED: '0', DO_NOT_TRACK: '0' }, 'node=v1 turbo=2');
    assert.deepEqual(env, { PATH: '/bin', TURBO_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', TURBO_NO_UPDATE_NOTIFIER: '1', STUDIO_TOOL_VERSIONS: 'node=v1 turbo=2' });
  });
  it('puts the Node and turbo versions in the cache key', () => {
    const root = fixture({ 'node_modules/turbo/package.json': { version: '9.9.9' } });
    assert.equal(toolVersions(root, 'v26.0.0'), 'node=v26.0.0 turbo=9.9.9');
    assert.equal(toolVersions(fixture({}), 'v26.0.0'), 'node=v26.0.0 turbo=missing');
    assert.match(toolVersions(fixture({})), /^node=v\d+/);
  });
  it('always uses the local cache only', () => {
    assert.deepEqual(turboArgs('test', { mode: 'full' }), ['run', 'test', '--cache=local:rw', '--output-logs=new-only']);
    assert.deepEqual(turboArgs('lint', { mode: 'affected', base: SHA }), ['run', 'lint', '--cache=local:rw', '--output-logs=new-only', '--affected']);
  });
});

describe('run-tasks: affected or full', () => {
  const root = baseRepo();
  it('affected when only project files changed (committed, staged or untracked)', () => {
    const plan = planAffected(root, fakeGit(healthy('products/a/src/index.mjs\0packages/ui/index.mjs\0', 'products/b/new.mjs\0')));
    assert.deepEqual(plan, { mode: 'affected', base: SHA, changed: 3 });
  });
  it('full when a file outside every project changed', () => {
    for (const [diff, untracked] of [['package-lock.json\0', ''], ['products/a/x.mjs\0', 'tools/x.mjs\0'], ['turbo.json\0', ''], ['products/README.md\0', ''], ['products/ab/x\0', '']]) {
      const plan = planAffected(root, fakeGit(healthy(diff, untracked)));
      assert.equal(plan.mode, 'full', diff + untracked);
      assert.match(plan.reason, /outside every project/);
    }
    const many = planAffected(root, fakeGit(healthy('a\0b\0c\0d\0e\0')));
    assert.match(many.reason, /\(a, b, c, and 2 more\)/);
  });
  it('full when the merge-base cannot be trusted', () => {
    const cases = [
      [{ 'rev-parse --is-shallow-repository': new Error('no git') }, /not a git checkout/],
      [{ ...healthy(), 'rev-parse --is-shallow-repository': 'true\n' }, /shallow/],
      [{ ...healthy(), 'rev-parse --verify': new Error('missing') }, /origin\/main is not available/],
      [{ ...healthy(), 'merge-base': new Error('none') }, /no merge-base/],
      [{ ...healthy(), 'merge-base': 'garbage\n' }, /no merge-base/],
      [{ ...healthy(), diff: new Error('x') }, /could not list/],
      [{ ...healthy(), 'ls-files': new Error('x') }, /could not list/],
    ];
    for (const [answers, reason] of cases) {
      const plan = planAffected(root, fakeGit(answers));
      assert.equal(plan.mode, 'full');
      assert.match(plan.reason, reason);
    }
  });
});

describe('run-tasks: with real git', () => {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  it('finds the merge-base in a full clone and falls back in a shallow one', () => {
    const origin = baseRepo();
    git(origin, 'init', '-q');
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', 'base');
    appendFileSync(join(origin, 'products/b/src/index.mjs'), '// two\n');
    git(origin, 'commit', '-qam', 'second');

    const full = track(join(tmpdir(), `platform-clone-${process.pid}-${Date.now()}`));
    execFileSync('git', ['clone', '-q', `file://${origin}`, full], { stdio: 'ignore' });
    git(full, 'checkout', '-qb', 'feature');
    appendFileSync(join(full, 'products/a/src/index.mjs'), '// change\n');
    const plan = planAffected(full);
    assert.equal(plan.mode, 'affected');
    assert.equal(plan.base, git(full, 'rev-parse', 'origin/main').trim());
    writeFileSync(join(full, 'notes.txt'), 'x');
    assert.equal(planAffected(full).mode, 'full', 'an untracked root file means a full run');

    const shallow = track(join(tmpdir(), `platform-shallow-${process.pid}-${Date.now()}`));
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, shallow], { stdio: 'ignore' });
    assert.match(planAffected(shallow).reason, /shallow/);

    const plain = fixture({ 'package.json': { name: 'x', workspaces: [] } });
    assert.equal(planAffected(plain, () => { throw new Error('not a repo'); }).mode, 'full');
  });
});

describe('run-tasks: command line', () => {
  const withTurbo = () => {
    const root = baseRepo();
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(root, 'node_modules/.bin/turbo'), '');
    return root;
  };
  it('refuses unknown tasks and flags', () => {
    const errors = [];
    for (const argv of [[], ['deploy'], ['test', '--force'], ['test', '--affected', '--remote-only']]) {
      assert.equal(main(argv, { root: withTurbo(), error: m => errors.push(m) }), 2);
    }
    assert.match(errors[0], /usage/);
  });
  it('asks for npm ci when turbo is missing', () => {
    const errors = [];
    assert.equal(main(['test'], { root: baseRepo(), error: m => errors.push(m) }), 2);
    assert.match(errors[0], /npm ci/);
  });
  it('runs turbo with the safe environment and passes its exit code on', () => {
    const root = withTurbo();
    const calls = [];
    const spawn = (bin, args, opts) => { calls.push({ bin, args, opts }); return { status: 3 }; };
    assert.equal(main(['build'], { root, env: { PATH: '/bin', TURBO_TOKEN: 'secret' }, spawn, log: () => {} }), 3);
    assert.equal(calls[0].bin, join(root, 'node_modules/.bin/turbo'));
    assert.deepEqual(calls[0].args, ['run', 'build', '--cache=local:rw', '--output-logs=new-only']);
    assert.equal(calls[0].opts.env.TURBO_TOKEN, undefined);
    assert.equal(calls[0].opts.env.TURBO_TELEMETRY_DISABLED, '1');
    assert.equal(calls[0].opts.cwd, root);
    assert.equal(main(['build'], { root, env: {}, spawn: () => ({ status: null }), log: () => {} }), 1, 'a killed turbo is a failure');
  });
  it('passes the merge-base for an affected run and explains a full run', () => {
    const root = withTurbo();
    const calls = [];
    const logs = [];
    const spawn = (bin, args, opts) => { calls.push({ args, opts }); return { status: 0 }; };
    assert.equal(main(['test', '--affected'], { root, env: { TURBO_SCM_BASE: 'evil' }, spawn, git: fakeGit(healthy('products/a/x.mjs\0')), log: m => logs.push(m) }), 0);
    assert.ok(calls[0].args.includes('--affected'));
    assert.equal(calls[0].opts.env.TURBO_SCM_BASE, SHA);
    assert.match(logs[0], /affected since aaaaaaaaaaaa/);
    assert.equal(main(['lint', '--affected'], { root, env: {}, spawn, git: fakeGit({ ...healthy(), 'rev-parse --is-shallow-repository': 'true\n' }), log: m => logs.push(m) }), 0);
    assert.ok(!calls[1].args.includes('--affected'));
    assert.equal(calls[1].opts.env.TURBO_SCM_BASE, undefined);
    assert.match(logs[1], /every project: the clone is shallow/);
  });
  it('reports a turbo that cannot start', () => {
    const errors = [];
    assert.equal(main(['check'], { root: withTurbo(), env: {}, spawn: () => ({ error: new Error('EACCES') }), error: m => errors.push(m) }), 2);
    assert.match(errors[0], /could not start turbo: EACCES/);
  });
});
