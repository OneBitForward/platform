import assert from 'node:assert/strict';
import { execFileSync, spawn as spawnAsync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { emptyConfigDir, isInert, main, parseArgs, planAffected, statusPaths, toolVersions, turboArgs, turboBinary, turboEnv } from '../run-tasks.mjs';
import { baseRepo, cleanup, fixture, track } from './helpers.mjs';

after(cleanup);

const REPO = join(import.meta.dirname, '..', '..');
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
  status: '',
});

/** A fixture with the pinned turbo and a fake platform package for darwin-arm64. */
function withTurbo(version = '2.11.14', native = version) {
  const root = baseRepo({
    'package.json': { name: '@x/root', workspaces: ['packages/*', 'products/*'], devDependencies: { turbo: '2.11.14' } },
    'node_modules/turbo/package.json': { version },
    'node_modules/@turbo/darwin-arm64/package.json': { version: native },
    'node_modules/@turbo/darwin-arm64/bin/turbo': '#!/bin/sh\n',
  });
  return root;
}

describe('run-tasks: environment', () => {
  it('drops TURBO_*, VERCEL_* and proxy variables, empties the credentials and points at an empty config folder', () => {
    const env = turboEnv({ PATH: '/bin', TURBO_TOKEN: 't', TURBO_TEAM: 'x', TURBO_API: 'https://x', TURBO_REMOTE_ONLY: '1', TURBO_CACHE: 'remote:rw', turbo_token: 't', VERCEL_ARTIFACTS_TOKEN: 'v',
      TURBO_TELEMETRY_DISABLED: '0', DO_NOT_TRACK: '0', HTTPS_PROXY: 'p', http_proxy: 'p', ALL_PROXY: 'p', NO_PROXY: 'x', npm_config_https_proxy: 'p', TURBO_EXPERIMENTAL_OTEL_ENABLED: '1' }, 'node=v1 turbo=2', '/cfg');
    assert.deepEqual(env, { PATH: '/bin', TURBO_TOKEN: '', TURBO_TEAM: '', TURBO_TEAMID: '', TURBO_CONFIG_DIR_PATH: '/cfg', VERCEL_CONFIG_DIR_PATH: '/cfg', TURBO_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', TURBO_NO_UPDATE_NOTIFIER: '1', STUDIO_TOOL_VERSIONS: 'node=v1 turbo=2' });
  });
  it('puts the Node and turbo versions in the cache key', () => {
    const root = fixture({ 'node_modules/turbo/package.json': { version: '9.9.9' } });
    assert.equal(toolVersions(root, 'v26.0.0'), 'node=v26.0.0 turbo=9.9.9');
    assert.equal(toolVersions(fixture({}), 'v26.0.0'), 'node=v26.0.0 turbo=missing');
    assert.match(toolVersions(fixture({})), /^node=v\d+/);
  });
  it('uses the local cache only; --force writes without reading', () => {
    assert.deepEqual(turboArgs('test', { mode: 'full' }), ['run', 'test', '--cache=local:rw', '--output-logs=new-only']);
    assert.deepEqual(turboArgs('lint', { mode: 'affected', base: SHA }), ['run', 'lint', '--cache=local:rw', '--output-logs=new-only', '--affected']);
    assert.deepEqual(turboArgs('build', { mode: 'full' }, { force: true, filter: '@x/a' }), ['run', 'build', '--cache=local:w', '--output-logs=new-only', '--filter=@x/a']);
  });
  it('creates a private, empty config folder and refuses .turbo/config.json', () => {
    const root = fixture({ 'package.json': {} });
    const dir = emptyConfigDir(root);
    assert.equal(dir, join(root, '.turbo', 'no-user-config'));
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(emptyConfigDir(root), dir, 'idempotent');
    writeFileSync(join(dir, 'config.json'), '{"token":"t"}');
    assert.throws(() => emptyConfigDir(root), /must stay empty/);
    rmSync(join(dir, 'config.json'));
    writeFileSync(join(root, '.turbo', 'config.json'), '{"teamid":"team_x"}');
    assert.throws(() => emptyConfigDir(root), /turbo link/);
    const linked = fixture({ elsewhere: '' });
    symlinkSync(join(linked, 'elsewhere'), join(linked, '.turbo'));
    assert.throws(() => emptyConfigDir(linked), /real folder/);
    const sub = fixture({ '.turbo/x': '' });
    symlinkSync(join(sub, '.turbo/x'), join(sub, '.turbo/no-user-config'));
    assert.throws(() => emptyConfigDir(sub), /no-user-config must be a real folder|EEXIST/);
  });
});

describe('run-tasks: the turbo binary (R1)', () => {
  it('resolves the platform package binary, never the JS shim', () => {
    const root = withTurbo();
    // Compare real paths: the temporary folder may itself sit behind a link (macOS /var -> /private/var).
    assert.equal(realpathSync(turboBinary(root, 'darwin', 'arm64')), realpathSync(join(root, 'node_modules/@turbo/darwin-arm64/bin/turbo')));
  });
  it('fails closed when the platform package is missing, so nothing is installed on the fly', () => {
    const root = withTurbo();
    rmSync(join(root, 'node_modules/@turbo/darwin-arm64'), { recursive: true });
    assert.throws(() => turboBinary(root, 'darwin', 'arm64'), /@turbo\/darwin-arm64 is not installed; run npm ci/);
    const calls = [];
    const errors = [];
    // The real platform cannot be faked here, so the check runs for this machine's platform package.
    const code = main(['build'], { root, env: {}, spawn: (...a) => { calls.push(a); return { status: 0 }; }, error: m => errors.push(m), log: () => {} });
    assert.equal(code, 2);
    assert.equal(calls.length, 0, 'turbo was not started');
    assert.match(errors[0], /is not installed; run npm ci|disagree/);
  });
  it('refuses mismatched versions, unsupported platforms, links and binaries outside node_modules', () => {
    assert.throws(() => turboBinary(withTurbo('2.11.14', '2.11.13'), 'darwin', 'arm64'), /versions disagree/);
    assert.throws(() => turboBinary(withTurbo('2.11.13', '2.11.14'), 'darwin', 'arm64'), /versions disagree/);
    assert.throws(() => turboBinary(withTurbo(), 'aix', 'ppc64'), /no binary for aix-ppc64/);
    const noBin = withTurbo();
    rmSync(join(noBin, 'node_modules/@turbo/darwin-arm64/bin/turbo'));
    assert.throws(() => turboBinary(noBin, 'darwin', 'arm64'), /has no binary/);
    const link = withTurbo();
    rmSync(join(link, 'node_modules/@turbo/darwin-arm64/bin/turbo'));
    symlinkSync('/bin/sh', join(link, 'node_modules/@turbo/darwin-arm64/bin/turbo'));
    assert.throws(() => turboBinary(link, 'darwin', 'arm64'), /not a regular file/);
    const outside = withTurbo();
    const elsewhere = track(mkdtempSync(join(tmpdir(), 'platform-turbo-')));
    mkdirSync(join(elsewhere, 'bin'));
    writeFileSync(join(elsewhere, 'bin/turbo'), '');
    writeFileSync(join(elsewhere, 'package.json'), '{"version":"2.11.14"}');
    rmSync(join(outside, 'node_modules/@turbo/darwin-arm64'), { recursive: true });
    symlinkSync(elsewhere, join(outside, 'node_modules/@turbo/darwin-arm64'));
    assert.throws(() => turboBinary(outside, 'darwin', 'arm64'), /resolves outside node_modules/);
    const win = withTurbo();
    mkdirSync(join(win, 'node_modules/@turbo/windows-64/bin'), { recursive: true });
    writeFileSync(join(win, 'node_modules/@turbo/windows-64/package.json'), '{"version":"2.11.14"}');
    writeFileSync(join(win, 'node_modules/@turbo/windows-64/bin/turbo.exe'), '');
    assert.match(turboBinary(win, 'win32', 'x64'), /turbo\.exe$/);
  });
});

describe('run-tasks: arguments', () => {
  it('accepts a task with --affected, --filter and --force', () => {
    assert.deepEqual(parseArgs(['test']), { task: 'test', affected: false, filter: null, force: false });
    assert.deepEqual(parseArgs(['build', '--force', '--filter', '@x/a']), { task: 'build', affected: false, filter: '@x/a', force: true });
    assert.deepEqual(parseArgs(['lint', '--filter=@x/b', '--affected'].slice(0, 2)), { task: 'lint', affected: false, filter: '@x/b', force: false });
    for (const bad of [[], ['deploy'], ['test', '--remote-only'], ['test', '--affected', '--affected'], ['test', '--filter'], ['test', '--filter', 'a', '--filter=b'], ['test', '--force', '--force']]) {
      assert.throws(() => parseArgs(bad), /usage/, JSON.stringify(bad));
    }
    assert.throws(() => parseArgs(['test', '--affected', '--filter', '@x/a']), /cannot be combined/);
  });
  it('validates --filter against the workspace names', () => {
    const errors = [];
    assert.equal(main(['test', '--filter', '@x/nope'], { root: withTurbo(), binary: '/bin/true', error: m => errors.push(m) }), 2);
    assert.match(errors[0], /--filter must name a workspace package: @x\/ui, @x\/a, @x\/b/);
    assert.equal(main(['test', '--filter', '...'], { root: withTurbo(), binary: '/bin/true', error: () => {} }), 2);
    const calls = [];
    assert.equal(main(['test', '--filter', '@x/a'], { root: withTurbo(), binary: '/bin/true', env: {}, spawn: (b, a) => { calls.push(a); return { status: 0 }; } }), 0);
    assert.ok(calls[0].includes('--filter=@x/a'));
  });
  it('prints the usage for bad arguments', () => {
    const errors = [];
    assert.equal(main(['deploy'], { root: withTurbo(), error: m => errors.push(m) }), 2);
    assert.match(errors[0], /usage/);
  });
});

describe('run-tasks: affected or full', () => {
  const root = baseRepo();
  it('affected when only committed project files changed; outside changes in the tree do not count', () => {
    assert.equal(planAffected(root, fakeGit({ ...healthy('products/a/x.mjs\0'), status: ' M docs/a.md\0' })).mode, 'affected');
  });
  it('affected when only project files changed (committed, staged or untracked)', () => {
    const plan = planAffected(root, fakeGit(healthy('products/a/src/index.mjs\0packages/ui/index.mjs\0', 'products/b/new.mjs\0')));
    assert.deepEqual(plan, { mode: 'affected', base: SHA, changed: 3 });
  });
  it('docs/ and Markdown outside the projects affect nothing', () => {
    assert.deepEqual(planAffected(root, fakeGit(healthy('docs/monorepo.md\0README.md\0docs/x.png\0', 'AGENTS.md\0'))), { mode: 'none', base: SHA });
    assert.deepEqual(planAffected(root, fakeGit(healthy('docs/a.md\0products/a/README.md\0'))), { mode: 'affected', base: SHA, changed: 1 });
    assert.equal(isInert('docs/x.json'), true);
    assert.equal(isInert('CHANGELOG.MD'), true);
    assert.equal(isInert('tools/x.mjs'), false);
  });
  it('full when another file outside every project changed', () => {
    for (const [diff, untracked] of [['package-lock.json\0', ''], ['products/a/x.mjs\0', 'tools/x.mjs\0'], ['turbo.json\0', ''], ['products/ab/x\0', '']]) {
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
      [{ ...healthy('products/a/x.mjs\0'), status: new Error('x') }, /working tree/],
      [{ ...healthy('products/a/x.mjs\0'), status: ' M products/a/x.mjs\0' }, /uncommitted or untracked changes inside a project \(products\/a\/x\.mjs\)/],
      [{ ...healthy('products/a/x.mjs\0'), status: '?? products/b/new.mjs\0R  products/a/n.mjs\0products/a/o.mjs\0' }, /products\/b\/new\.mjs, and 2 more/],
    ];
    for (const [answers, reason] of cases) {
      const plan = planAffected(root, fakeGit(answers));
      assert.equal(plan.mode, 'full');
      assert.match(plan.reason, reason);
    }
  });
});

describe('run-tasks: git status -z records', () => {
  it('reads rename and copy records as two paths, the second one bare', () => {
    assert.deepEqual(statusPaths(' M products/a/x.mjs\0R  products/a/n.mjs\0ab products/a/o.mjs\0?? y\0'), ['products/a/x.mjs', 'products/a/n.mjs', 'ab products/a/o.mjs', 'y']);
    assert.deepEqual(statusPaths('C  products/a/copy.mjs\0M  orig.mjs\0 R new.mjs\0old.mjs\0'), ['products/a/copy.mjs', 'M  orig.mjs', 'new.mjs', 'old.mjs']);
    assert.deepEqual(statusPaths('RM products/a/n.mjs\0products/b/o.mjs\0'), ['products/a/n.mjs', 'products/b/o.mjs']);
    assert.deepEqual(statusPaths('R  dangling.mjs'), ['dangling.mjs']);
    assert.deepEqual(statusPaths('R  a\0\0'), ['a']);
    assert.deepEqual(statusPaths('odd\0XY \0'), ['odd', 'XY ']);
    assert.deepEqual(statusPaths(''), []);
  });
  it('a rename into or out of a project means a full run', () => {
    const root = baseRepo();
    for (const status of ['R  docs/n.md\0products/a/o.mjs\0', 'R  products/a/n.mjs\0docs/o.md\0']) {
      const plan = planAffected(root, fakeGit({ ...healthy('products/a/x.mjs\0'), status }));
      assert.equal(plan.mode, 'full', status);
      assert.match(plan.reason, /uncommitted or untracked changes inside a project/);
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
    assert.match(planAffected(full).reason, /uncommitted or untracked changes inside a project/);
    git(full, 'commit', '-qam', 'change');
    const plan = planAffected(full);
    assert.equal(plan.mode, 'affected');
    assert.equal(plan.base, git(full, 'rev-parse', 'origin/main').trim());
    writeFileSync(join(full, 'notes.txt'), 'x');
    assert.equal(planAffected(full).mode, 'full', 'an untracked root file means a full run');

    const shallow = track(join(tmpdir(), `platform-shallow-${process.pid}-${Date.now()}`));
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, shallow], { stdio: 'ignore' });
    assert.match(planAffected(shallow).reason, /shallow/);

    // A staged rename: git writes `R  <new>\0<old>\0`; the old path is bare, even when it looks like a record.
    const renamed = baseRepo({ 'ab c.txt': 'x\n' });
    git(renamed, 'init', '-q');
    git(renamed, 'add', '-A');
    git(renamed, 'commit', '-qm', 'base');
    git(renamed, 'mv', 'ab c.txt', 'products/a/src/c.txt');
    git(renamed, 'mv', 'products/b/src/index.mjs', 'products/b/src/main.mjs');
    const status = git(renamed, '-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all');
    assert.deepEqual(statusPaths(status).sort(), ['ab c.txt', 'products/a/src/c.txt', 'products/b/src/index.mjs', 'products/b/src/main.mjs']);

    const plain = fixture({ 'package.json': { name: 'x', workspaces: [] } });
    assert.equal(planAffected(plain, () => { throw new Error('not a repo'); }).mode, 'full');
  });
});

describe('run-tasks: command line', () => {
  const opts = extra => ({ root: withTurbo(), binary: '/bin/true', env: {}, log: () => {}, error: () => {}, ...extra });
  it('runs turbo with the safe environment and passes its exit code on', () => {
    const calls = [];
    const spawn = (bin, args, o) => { calls.push({ bin, args, o }); return { status: 3 }; };
    const root = withTurbo();
    assert.equal(main(['build'], { ...opts(), root, env: { PATH: '/bin', TURBO_TOKEN: 'secret', HTTPS_PROXY: 'x' }, spawn }), 3);
    assert.equal(calls[0].bin, '/bin/true');
    assert.deepEqual(calls[0].args, ['run', 'build', '--cache=local:rw', '--output-logs=new-only']);
    assert.equal(calls[0].o.env.TURBO_TOKEN, '');
    assert.equal(calls[0].o.env.HTTPS_PROXY, undefined);
    assert.equal(calls[0].o.env.TURBO_CONFIG_DIR_PATH, join(root, '.turbo', 'no-user-config'));
    assert.equal(calls[0].o.cwd, root);
    assert.equal(main(['build'], opts({ spawn: () => ({ status: null }) })), 1, 'a killed turbo is a failure');
  });
  it('passes the merge-base for an affected run, explains a full run and skips a docs-only change', () => {
    const calls = [];
    const logs = [];
    const spawn = (bin, args, o) => { calls.push({ args, o }); return { status: 0 }; };
    assert.equal(main(['test', '--affected'], opts({ env: { TURBO_SCM_BASE: 'evil' }, spawn, git: fakeGit(healthy('products/a/x.mjs\0')), log: m => logs.push(m) })), 0);
    assert.ok(calls[0].args.includes('--affected'));
    assert.equal(calls[0].o.env.TURBO_SCM_BASE, SHA);
    assert.match(logs[0], /affected since aaaaaaaaaaaa/);
    assert.equal(main(['lint', '--affected'], opts({ spawn, git: fakeGit({ ...healthy(), 'rev-parse --is-shallow-repository': 'true\n' }), log: m => logs.push(m) })), 0);
    assert.ok(!calls[1].args.includes('--affected'));
    assert.equal(calls[1].o.env.TURBO_SCM_BASE, undefined);
    assert.match(logs[1], /every project: the clone is shallow/);
    assert.equal(main(['test', '--affected'], opts({ spawn, git: fakeGit(healthy('docs/a.md\0')), log: m => logs.push(m) })), 0);
    assert.equal(calls.length, 2, 'turbo is not started for a docs-only change');
    assert.match(logs[2], /nothing to test/);
  });
  it('reports a turbo that cannot start, and refuses a linked remote cache', () => {
    const errors = [];
    assert.equal(main(['check'], opts({ spawn: () => ({ error: new Error('EACCES') }), error: m => errors.push(m) })), 2);
    assert.match(errors[0], /could not start turbo: EACCES/);
    const root = withTurbo();
    mkdirSync(join(root, '.turbo'));
    writeFileSync(join(root, '.turbo/config.json'), '{"teamid":"team_x"}');
    const calls = [];
    assert.equal(main(['check'], { ...opts(), root, spawn: () => { calls.push(1); return { status: 0 }; }, error: m => errors.push(m) }), 2);
    assert.equal(calls.length, 0);
    assert.match(errors[1], /turbo link/);
  });
});

describe('run-tasks: no network with a logged-in user (B1)', () => {
  // A loopback listener in its own process records the first line of every request it receives.
  async function listener() {
    const dir = track(mkdtempSync(join(tmpdir(), 'platform-listener-')));
    const log = join(dir, 'hits.log');
    writeFileSync(log, '');
    // A fixed script; the log path is an argument, never part of the source.
    const child = spawnAsync(process.execPath, [join(import.meta.dirname, '..', 'test-fixtures', 'listener.cjs'), log], { stdio: ['ignore', 'pipe', 'inherit'] });
    const port = await new Promise((res, rej) => {
      child.stdout.once('data', d => res(Number(String(d).trim())));
      child.once('exit', () => rej(new Error('listener exited')));
    });
    return { port, hits: () => readFileSync(log, 'utf8').split('\n').filter(Boolean), stop: () => child.kill() };
  }
  // A user with `turbo login` done, a team, an API URL and proxies, all pointing at the listener.
  function loggedInEnv(port) {
    const home = track(mkdtempSync(join(tmpdir(), 'platform-home-')));
    const url = `http://127.0.0.1:${port}`;
    const cfg = JSON.stringify({ token: 'tok_fake', teamId: 'team_fake', apiUrl: url });
    for (const d of [join(home, 'Library/Application Support/turborepo'), join(home, '.config/turborepo')]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'config.json'), cfg);
      chmodSync(join(d, 'config.json'), 0o600);
    }
    // The Vercel CLI's login, which turbo can also read.
    const vercel = join(home, 'Library/Application Support/com.vercel.cli');
    for (const d of [vercel, join(home, '.local/share/com.vercel.cli')]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'auth.json'), '{"token":"vtok_fake"}');
      writeFileSync(join(d, 'config.json'), '{"currentTeam":"team_fake"}');
    }
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), TURBO_TOKEN: 'tok_fake', TURBO_TEAM: 'team_fake', TURBO_API: url,
      VERCEL_CONFIG_DIR_PATH: vercel, VERCEL_ARTIFACTS_TOKEN: 'vtok_fake', VERCEL_ARTIFACTS_OWNER: 'team_fake', HTTPS_PROXY: url, HTTP_PROXY: url, ALL_PROXY: url, TURBO_TELEMETRY_DISABLED: '1' };
    delete env.NODE_TEST_CONTEXT;
    return env;
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));

  it('the real turbo binary makes zero connections through the wrapper; the same run without it phones home', async () => {
    const bin = turboBinary(REPO);
    assert.equal(existsSync(join(REPO, '.turbo', 'config.json')), false);
    const l = await listener();
    try {
      const env = loggedInEnv(l.port);
      const args = ['run', 'lint', '--filter=@onebitforward/design-system', '--cache=local:rw', '--output-logs=none'];
      // Positive control: turbo itself, with the user's login, reports cache events to the API.
      const control = spawnSync(bin, args, { cwd: REPO, env, encoding: 'utf8' });
      assert.equal(control.status, 0, control.stdout + control.stderr);
      await wait(300);
      assert.ok(l.hits().length > 0, 'control: turbo did not contact the planted API, so this test could not see an attempt');
      const before = l.hits().length;
      // Through the wrapper: twice, so a cache hit is covered too.
      for (let i = 0; i < 2; i++) {
        assert.equal(main(['lint', '--filter', '@onebitforward/design-system'], { root: REPO, env, log: () => {} }), 0);
      }
      await wait(300);
      assert.deepEqual(l.hits().slice(before), [], 'the wrapper must make no connections');
    } finally {
      l.stop();
    }
  });
});
