// Runs a Turborepo task for every project, one project, or only the affected projects. Node built-ins only.
//
//   node tools/run-tasks.mjs <build|test|lint|check> [--affected | --filter <package>] [--force]
//
// Every Turborepo run in this repository goes through here, so the same safety settings always apply:
//   * the platform binary (@turbo/<os>-<arch>) runs directly. The `turbo` JS shim is never used, because when
//     the binary is missing it falls back to `npm install` (network, scripts on) or to x64 emulation;
//   * the cache is local only (--cache=local:rw);
//   * no token, team, API URL or proxy reaches turbo, in two independent layers (each one alone stopped every
//     request in our tests): every TURBO_*, VERCEL_* and *_proxy variable is dropped and TURBO_TOKEN,
//     TURBO_TEAM and TURBO_TEAMID are set empty, which neutralises a `turbo login` token; and
//     TURBO_CONFIG_DIR_PATH and VERCEL_CONFIG_DIR_PATH (where turbo looks for its own config and the Vercel
//     CLI's auth.json) point at an empty folder in .turbo/, so the user's config folders are not read. Without
//     these, turbo posts cache events to the remote API on every cacheable run, even with the remote cache off;
//   * it refuses to run when .turbo/config.json (written by `turbo link`) exists;
//   * telemetry and the update notifier are off (TURBO_TELEMETRY_DISABLED, DO_NOT_TRACK, TURBO_NO_UPDATE_NOTIFIER);
//   * the Node version and the turbo version are part of every cache key (STUDIO_TOOL_VERSIONS, a globalEnv).
//
// --affected runs the task only for projects changed since the merge-base with origin/main, and their
// dependents. docs/ and Markdown files outside every project affect nothing. It runs every project, and
// says why, when the answer could be wrong: the clone is shallow, origin/main is missing, there is no
// merge-base, another file outside every project changed (root config, lockfile, tools and so on), or a
// project has uncommitted or untracked changes (turbo compares commits only).
// --filter <package> runs the task for one workspace package (and what it depends on).
// --force ignores cache hits and rewrites the local cache (--cache=local:w), for release builds.

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listWorkspaces, loadProjects } from './boundaries.mjs';

export const TASKS = new Set(['build', 'test', 'lint', 'check']);
export const BASE_REF = 'origin/main';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PLATFORMS = { darwin: 'darwin', linux: 'linux', win32: 'windows' };
const ARCHS = { x64: '64', arm64: 'arm64' };
const USAGE = 'usage: node tools/run-tasks.mjs <build|test|lint|check> [--affected | --filter <package>] [--force]';

/** The environment for turbo: the caller's, minus anything that could make it talk to a server. */
export function turboEnv(env, toolVersions, configDir) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(?:TURBO_|VERCEL_)/i.test(k) || /(?:^|_)proxy$/i.test(k)) continue;
    out[k] = v;
  }
  out.TURBO_TOKEN = '';
  out.TURBO_TEAM = '';
  out.TURBO_TEAMID = '';
  out.TURBO_CONFIG_DIR_PATH = configDir;
  out.VERCEL_CONFIG_DIR_PATH = configDir;
  out.TURBO_TELEMETRY_DISABLED = '1';
  out.DO_NOT_TRACK = '1';
  out.TURBO_NO_UPDATE_NOTIFIER = '1';
  out.STUDIO_TOOL_VERSIONS = toolVersions;
  return out;
}

/** "node=v26.15.1 turbo=2.11.14" from the running Node and the installed turbo package. */
export function toolVersions(root, nodeVersion = process.version) {
  let turbo = 'missing';
  try { turbo = JSON.parse(readFileSync(join(root, 'node_modules', 'turbo', 'package.json'), 'utf8')).version; } catch { /* reported by turboBinary */ }
  return `node=${nodeVersion} turbo=${turbo}`;
}

/**
 * The platform binary of the pinned turbo, checked: a regular file inside node_modules (no link), with the
 * same version as the turbo package and the root devDependency. Throws with a message otherwise.
 */
export function turboBinary(root, platform = process.platform, arch = process.arch) {
  if (!PLATFORMS[platform] || !ARCHS[arch]) throw new Error(`turbo has no binary for ${platform}-${arch}`);
  const pkgName = `@turbo/${PLATFORMS[platform]}-${ARCHS[arch]}`;
  const nodeModules = join(root, 'node_modules');
  const readVersion = path => {
    try { return JSON.parse(readFileSync(path, 'utf8')).version; } catch { return null; }
  };
  const pinned = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies?.turbo;
  const shim = readVersion(join(nodeModules, 'turbo', 'package.json'));
  const native = readVersion(join(nodeModules, pkgName, 'package.json'));
  if (!native) throw new Error(`${pkgName} is not installed; run npm ci (turbo is never installed on the fly)`);
  if (native !== pinned || shim !== pinned) throw new Error(`turbo versions disagree: package.json ${pinned}, turbo ${shim}, ${pkgName} ${native}; run npm ci`);
  const bin = join(nodeModules, pkgName, 'bin', platform === 'win32' ? 'turbo.exe' : 'turbo');
  let st;
  try { st = lstatSync(bin); } catch { throw new Error(`${pkgName} has no binary; run npm ci`); }
  if (!st.isFile()) throw new Error(`${bin} is not a regular file`);
  const real = realpathSync(bin);
  if (!real.startsWith(realpathSync(nodeModules) + sep)) throw new Error(`${bin} resolves outside node_modules`);
  return real;
}

/** An empty folder for TURBO_CONFIG_DIR_PATH, inside .turbo/, private to the user. Throws if unsafe. */
export function emptyConfigDir(root) {
  const turboDir = join(root, '.turbo');
  const lstatOrNull = p => {
    try { return lstatSync(p); } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  const t = lstatOrNull(turboDir);
  if (t && (t.isSymbolicLink() || !t.isDirectory())) throw new Error('.turbo must be a real folder');
  if (lstatOrNull(join(turboDir, 'config.json'))) {
    throw new Error('.turbo/config.json exists (written by `turbo link`); it links a remote cache. Delete it to run tasks');
  }
  const dir = join(turboDir, 'no-user-config');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('.turbo/no-user-config must be a real folder');
  chmodSync(dir, 0o700);
  if (readdirSync(dir).length) throw new Error('.turbo/no-user-config must stay empty; delete what is in it');
  return dir;
}

function defaultGit(root) {
  return args => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
}

/** Changes outside every project that cannot change a task result. */
export function isInert(file) {
  return file.startsWith('docs/') || file.toLowerCase().endsWith('.md');
}

/**
 * The paths in `git status --porcelain=v1 -z` output. Each record is `XY <path>`; a rename or copy record (R or
 * C in X or Y) is followed by one more entry, the original path, written bare (no status). Both paths count.
 * A record that is not `XY <path>` is kept whole, so it still counts as a change.
 */
export function statusPaths(status) {
  const entries = status.split('\0');
  const paths = [];
  for (let i = 0; i < entries.length; i++) {
    const t = entries[i];
    if (t === '') continue;
    if (!/^.. ./s.test(t)) { paths.push(t); continue; }
    paths.push(t.slice(3));
    if (/[RC]/.test(t.slice(0, 2)) && i + 1 < entries.length) {
      i++;
      if (entries[i] !== '') paths.push(entries[i]);
    }
  }
  return paths;
}

/**
 * Decides between an affected run and a full run.
 * Returns { mode: 'affected', base, changed }, { mode: 'none', base } or { mode: 'full', reason }.
 */
export function planAffected(root, git = defaultGit(root)) {
  const run = args => {
    try { return git(args); } catch { return null; }
  };
  const shallow = run(['rev-parse', '--is-shallow-repository']);
  if (shallow === null) return { mode: 'full', reason: 'not a git checkout' };
  if (shallow.trim() === 'true') return { mode: 'full', reason: 'the clone is shallow, so the merge-base is unknown' };
  if (run(['rev-parse', '--verify', '--quiet', `${BASE_REF}^{commit}`]) === null) return { mode: 'full', reason: `${BASE_REF} is not available` };
  const base = (run(['merge-base', 'HEAD', BASE_REF]) ?? '').trim();
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(base)) return { mode: 'full', reason: `HEAD has no merge-base with ${BASE_REF}` };
  // Changes since the base: committed, staged, unstaged and untracked.
  const diff = run(['diff', '--name-only', '-z', '--no-renames', base]);
  const untracked = run(['ls-files', '--others', '--exclude-standard', '-z']);
  if (diff === null || untracked === null) return { mode: 'full', reason: 'git could not list the changed files' };
  const changed = [...diff.split('\0'), ...untracked.split('\0')].filter(Boolean);
  const { dirs } = listWorkspaces(root);
  const inProject = file => dirs.some(dir => file.startsWith(`${dir}/`));
  const outside = changed.filter(file => !inProject(file) && !isInert(file));
  if (outside.length) {
    const shown = outside.slice(0, 3).join(', ') + (outside.length > 3 ? `, and ${outside.length - 3} more` : '');
    return { mode: 'full', reason: `files outside every project changed (${shown})` };
  }
  // turbo --affected compares commits: a change in the working tree (staged, unstaged or untracked) inside a
  // project could be missed, so then every project runs.
  const status = run(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (status === null) return { mode: 'full', reason: 'git could not list the working tree changes' };
  const dirty = statusPaths(status).filter(inProject);
  if (dirty.length) return { mode: 'full', reason: `uncommitted or untracked changes inside a project (${dirty[0]}${dirty.length > 1 ? `, and ${dirty.length - 1} more` : ''}); turbo --affected compares commits only` };
  const projectFiles = changed.filter(inProject).length;
  return projectFiles ? { mode: 'affected', base, changed: projectFiles } : { mode: 'none', base };
}

export function turboArgs(task, plan, { filter = null, force = false } = {}) {
  const args = ['run', task, force ? '--cache=local:w' : '--cache=local:rw', '--output-logs=new-only'];
  if (plan?.mode === 'affected') args.push('--affected');
  if (filter) args.push(`--filter=${filter}`);
  return args;
}

/** Parses the arguments. Returns { task, affected, filter, force } or throws with the usage text. */
export function parseArgs(argv) {
  const [task, ...rest] = argv;
  if (!TASKS.has(task)) throw new Error(USAGE);
  const opts = { task, affected: false, filter: null, force: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--affected' && !opts.affected) opts.affected = true;
    else if (a === '--force' && !opts.force) opts.force = true;
    else if (a === '--filter' && opts.filter === null && i + 1 < rest.length) opts.filter = rest[++i];
    else if (a.startsWith('--filter=') && opts.filter === null) opts.filter = a.slice('--filter='.length);
    else throw new Error(USAGE);
  }
  if (opts.affected && opts.filter !== null) throw new Error('--affected and --filter cannot be combined');
  return opts;
}

export function main(argv, { root = ROOT, env = process.env, spawn = spawnSync, git, binary, log = console.log, error = console.error } = {}) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    error(e.message);
    return 2;
  }
  if (opts.filter !== null) {
    const names = loadProjects(root).projects.map(p => p.name);
    if (!names.includes(opts.filter)) {
      error(`--filter must name a workspace package: ${names.join(', ')}`);
      return 2;
    }
  }
  let bin;
  let configDir;
  try {
    bin = binary ?? turboBinary(root);
    configDir = emptyConfigDir(root);
  } catch (e) {
    error(`run-tasks: ${e.message}`);
    return 2;
  }
  const childEnv = turboEnv(env, toolVersions(root), configDir);
  let plan = { mode: 'full', reason: 'requested' };
  if (opts.affected) {
    plan = planAffected(root, git ?? defaultGit(root));
    if (plan.mode === 'none') {
      log(`run-tasks: no project changed since ${plan.base.slice(0, 12)} (only docs or Markdown); nothing to ${opts.task}`);
      return 0;
    }
    if (plan.mode === 'affected') {
      childEnv.TURBO_SCM_BASE = plan.base;
      log(`run-tasks: ${opts.task} for projects affected since ${plan.base.slice(0, 12)} (merge-base with ${BASE_REF})`);
    } else {
      log(`run-tasks: running ${opts.task} for every project: ${plan.reason}`);
    }
  }
  const result = spawn(bin, turboArgs(opts.task, plan, opts), { cwd: root, env: childEnv, stdio: 'inherit' });
  if (result.error) {
    error(`run-tasks: could not start turbo: ${result.error.message}`);
    return 2;
  }
  return result.status ?? 1;
}

/* node:coverage ignore next */
if (import.meta.main) process.exitCode = main(process.argv.slice(2));
