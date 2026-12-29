// Runs a Turborepo task for every project, or only for affected projects. Node built-ins only.
//
//   node tools/run-tasks.mjs <build|test|lint|check> [--affected]
//
// Every Turborepo run in this repository goes through here, so the same safety settings always apply:
//   * telemetry and the update notifier are off (TURBO_TELEMETRY_DISABLED, DO_NOT_TRACK, TURBO_NO_UPDATE_NOTIFIER);
//   * the cache is local only (--cache=local:rw), and every TURBO_* and VERCEL_* variable from the caller's
//     environment is dropped, so a token, team, API URL or remote-cache switch can never reach turbo;
//   * the Node version and the turbo version are part of every cache key (STUDIO_TOOL_VERSIONS, a globalEnv).
//
// --affected runs the task only for projects changed since the merge-base with origin/main, and their
// dependents. It falls back to a full run, and says why, when the answer could be wrong:
//   * the clone is shallow, origin/main is missing, or there is no merge-base;
//   * a changed file lies outside every project (root config, lockfile, tools, docs and so on).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listWorkspaces } from './boundaries.mjs';

export const TASKS = new Set(['build', 'test', 'lint', 'check']);
export const BASE_REF = 'origin/main';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** The environment for turbo: the caller's, minus every TURBO_* / VERCEL_* variable, plus the safety settings. */
export function turboEnv(env, toolVersions) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(?:TURBO_|VERCEL_)/i.test(k)) continue;
    out[k] = v;
  }
  out.TURBO_TELEMETRY_DISABLED = '1';
  out.DO_NOT_TRACK = '1';
  out.TURBO_NO_UPDATE_NOTIFIER = '1';
  out.STUDIO_TOOL_VERSIONS = toolVersions;
  return out;
}

/** "node=v26.15.1 turbo=2.11.14" from the running Node and the installed turbo package. */
export function toolVersions(root, nodeVersion = process.version) {
  let turbo = 'missing';
  try { turbo = JSON.parse(readFileSync(join(root, 'node_modules', 'turbo', 'package.json'), 'utf8')).version; } catch { /* reported when turbo is run */ }
  return `node=${nodeVersion} turbo=${turbo}`;
}

function defaultGit(root) {
  return args => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/**
 * Decides between an affected run and a full run.
 * Returns { mode: 'affected', base } or { mode: 'full', reason }.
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
  const outside = changed.filter(file => !dirs.some(dir => file.startsWith(`${dir}/`)));
  if (outside.length) {
    const shown = outside.slice(0, 3).join(', ') + (outside.length > 3 ? `, and ${outside.length - 3} more` : '');
    return { mode: 'full', reason: `files outside every project changed (${shown})` };
  }
  return { mode: 'affected', base, changed: changed.length };
}

export function turboArgs(task, plan) {
  const args = ['run', task, '--cache=local:rw', '--output-logs=new-only'];
  if (plan?.mode === 'affected') args.push('--affected');
  return args;
}

export function main(argv, { root = ROOT, env = process.env, spawn = spawnSync, git, log = console.log, error = console.error } = {}) {
  const [task, ...rest] = argv;
  if (!TASKS.has(task) || rest.some(a => a !== '--affected')) {
    error('usage: node tools/run-tasks.mjs <build|test|lint|check> [--affected]');
    return 2;
  }
  const bin = join(root, 'node_modules', '.bin', 'turbo');
  if (!existsSync(bin)) {
    error('turbo is not installed; run npm ci first');
    return 2;
  }
  const childEnv = turboEnv(env, toolVersions(root));
  let plan = { mode: 'full', reason: 'requested' };
  if (rest.includes('--affected')) {
    plan = planAffected(root, git ?? defaultGit(root));
    if (plan.mode === 'affected') {
      childEnv.TURBO_SCM_BASE = plan.base;
      log(`run-tasks: ${task} for projects affected since ${plan.base.slice(0, 12)} (merge-base with ${BASE_REF})`);
    } else {
      log(`run-tasks: running ${task} for every project: ${plan.reason}`);
    }
  }
  const result = spawn(bin, turboArgs(task, plan), { cwd: root, env: childEnv, stdio: 'inherit' });
  if (result.error) {
    error(`run-tasks: could not start turbo: ${result.error.message}`);
    return 2;
  }
  return result.status ?? 1;
}

/* node:coverage ignore next */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
