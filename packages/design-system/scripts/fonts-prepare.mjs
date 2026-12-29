// Prepares the shipped font files from the official upstream releases: each
// upstream variable font is subset into a "latin" and a "latin-ext" WOFF2
// file with fonttools (pyftsubset), using the pinned options below. This is a
// maintainer tool, not part of npm test or CI (CI has no fonttools).
//
//   node scripts/fonts-prepare.mjs --upstream <folder with the upstream files>
//
// The folder must hold the upstream files named as in fonts/SOURCES.json
// ("upstream" entries); each is checked against its recorded sha256 first.
// The script refuses any other fonttools or brotli version than the recorded
// one, runs every subset twice in two fresh folders and fails unless the two
// results are byte-identical, then writes fonts/<file> and records the exact
// arguments, sizes and hashes in fonts/SOURCES.json. pyftsubset is started
// with execFile (no shell) and a fixed environment.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codepoints, codepointsSha256, fontDetails, inRanges, readFont, unicodeRanges } from './font-metrics.mjs';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The pinned tool. Output bytes depend on fonttools and on the Brotli library it uses. */
export const TOOL = { name: 'fonttools', command: 'pyftsubset', version: '4.69.1', brotli: '1.2.1' };

/**
 * OpenType layout features kept in every file: the defaults a browser applies
 * (ccmp, locl, mark, mkmk, kern, calt, liga, clig, rlig, rvrn) and the ones
 * the design system sets: tnum (font-variant-numeric: tabular-nums), case,
 * and cv11 and ss01 (font-feature-settings on body). Missing features in a
 * font are skipped by pyftsubset.
 */
export const LAYOUT_FEATURES = ['calt', 'case', 'ccmp', 'clig', 'cv11', 'kern', 'liga', 'locl', 'mark', 'mkmk', 'rlig', 'rvrn', 'ss01', 'tnum'];

/**
 * Pinned pyftsubset options. --no-hinting drops TrueType instructions, which
 * variable fonts on the web do not need; --name-IDs=* keeps every name record,
 * including copyright (0) and the licence (13, 14); --no-recalc-timestamp keeps
 * head.modified from upstream; --no-harfbuzz-repacker uses only fonttools'
 * own table packer, so the result does not depend on another library.
 */
export const OPTIONS = ['--flavor=woff2', `--layout-features=${LAYOUT_FEATURES.join(',')}`, '--no-hinting', '--name-IDs=*', '--no-recalc-timestamp', '--no-harfbuzz-repacker'];

/** The fixed environment pyftsubset runs with (plus PATH). */
export const ENVIRONMENT = { SOURCE_DATE_EPOCH: '0', PYTHONHASHSEED: '0', LC_ALL: 'C' };
const FILE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.woff2$/;
const UPSTREAM_NAME = /^[A-Za-z0-9][A-Za-z0-9 ,.[\]_-]{0,100}\.ttf$/;
const sha256 = data => createHash('sha256').update(data).digest('hex');

/** The pyftsubset argument for a manifest unicode-range ("U+0000-00FF, U+0131" -> "--unicodes=U+0000-00FF,U+0131"). */
export const unicodesOption = range => `--unicodes=${range.replace(/\s+/g, '')}`;

/** The exact pyftsubset arguments for one shipped file. Paths are relative to the work folder. */
export function subsetArguments({ upstream, file, unicodeRange }) {
  if (!UPSTREAM_NAME.test(upstream) || !FILE_NAME.test(file)) throw new Error(`fonts-prepare: bad file name ${JSON.stringify(upstream)} or ${JSON.stringify(file)}`);
  return [upstream, `--output-file=${file}`, unicodesOption(unicodeRange), ...OPTIONS];
}

/** Every file to make: the SOURCES.json entries joined with the manifest faces and subsets. */
export function plan(manifest, sources) {
  const faces = new Map(manifest.fonts.families.flatMap(f => f.faces.map(face => [face.file.slice('fonts/'.length), face])));
  return sources.families.flatMap(family => family.files.map(entry => {
    const face = faces.get(entry.file);
    if (!face) throw new Error(`fonts-prepare: ${entry.file} is in SOURCES.json but not in the manifest`);
    const upstream = family.upstream.find(u => u.name === entry.upstream);
    if (!upstream) throw new Error(`fonts-prepare: ${entry.file} names unknown upstream file ${entry.upstream}`);
    const subset = manifest.fonts.subsets.find(s => s.name === face.subset);
    if (!subset) throw new Error(`fonts-prepare: ${entry.file} names unknown subset ${face.subset}`);
    return { family: family.family, entry, upstream, subset: face.subset, ranges: unicodeRanges(subset.unicodeRange), args: subsetArguments({ upstream: upstream.name, file: entry.file, unicodeRange: subset.unicodeRange }) };
  }));
}

/**
 * The pyftsubset to use, resolved once: the first PATH entry (absolute folders
 * only) holding it, followed to its real path, which must be an executable
 * regular file. The version check and every run use this same path.
 */
export function resolveTool({ env = process.env } = {}) {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue; // an empty or relative entry would search the working folder
    let real;
    try {
      real = realpathSync(join(dir, TOOL.command));
    } catch {
      continue;
    }
    const info = statSync(real);
    if (info.isFile() && (info.mode & 0o111) !== 0) return real;
  }
  throw new Error(`fonts-prepare: ${TOOL.command} is not on PATH as an executable file. Install fonttools (Homebrew, see the studio Brewfile).`);
}

/** fonttools and brotli versions of the given pyftsubset (read from its interpreter). */
export function toolVersions(tool, { env = process.env, exec = execFileSync } = {}) {
  if (typeof tool !== 'string' || !isAbsolute(tool)) throw new Error('fonts-prepare: the tool path must be absolute');
  const shebang = /^#!(\/\S+)/.exec(readFileSync(tool, 'utf8').slice(0, 400));
  if (!shebang) throw new Error(`fonts-prepare: cannot find the interpreter of ${tool}`);
  const out = exec(shebang[1], ['-I', '-c', 'import fontTools, brotli; print(fontTools.version, brotli.__version__)'], { encoding: 'utf8', env: { ...ENVIRONMENT, PATH: env.PATH } });
  const [fonttools, brotli] = String(out).trim().split(/\s+/);
  return { fonttools, brotli };
}

function parseArgs(argv) {
  const at = argv.indexOf('--upstream');
  if (at === -1 || !argv[at + 1] || argv.length !== 2) throw new TypeError('Usage: fonts-prepare.mjs --upstream <folder with the upstream files>');
  return { upstream: resolve(argv[at + 1]) };
}

/** Run every subset in a fresh folder holding verified copies of the upstream files. Returns Map(file -> Buffer). */
function runAll(tool, jobs, inputs, run) {
  const dir = mkdtempSync(join(tmpdir(), 'ob-fonts-'));
  try {
    for (const [name, data] of inputs) writeFileSync(join(dir, name), data);
    const out = new Map();
    for (const job of jobs) {
      run(tool, job.args, { cwd: dir, env: { ...ENVIRONMENT, PATH: process.env.PATH }, stdio: 'pipe' });
      out.set(job.entry.file, readFileSync(join(dir, job.entry.file)));
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function main(argv = [], { root = PACKAGE_DIR, log = console.log, error = console.error, run = execFileSync, versions = toolVersions, findTool = resolveTool } = {}) {
  try {
    const { upstream } = parseArgs(argv);
    const tool = findTool();
    const found = versions(tool);
    if (found.fonttools !== TOOL.version || found.brotli !== TOOL.brotli) {
      throw new Error(`fonts-prepare: needs fonttools ${TOOL.version} with brotli ${TOOL.brotli}, found fonttools ${found.fonttools} with brotli ${found.brotli}. Other versions give other bytes.`);
    }
    const manifest = JSON.parse(readFileSync(join(root, 'components.manifest.json'), 'utf8'));
    const sourcesPath = join(root, 'fonts', 'SOURCES.json');
    const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'));
    const jobs = plan(manifest, sources);
    // Verify every upstream file before anything runs.
    const inputs = new Map();
    for (const u of sources.families.flatMap(f => f.upstream)) {
      if (typeof u.name !== 'string' || !UPSTREAM_NAME.test(u.name)) throw new Error(`fonts-prepare: bad upstream file name ${JSON.stringify(u.name)}`);
      if (inputs.has(u.name)) throw new Error(`fonts-prepare: upstream file name ${u.name} is used twice`);
      const path = join(upstream, u.name);
      if (!lstatSync(path).isFile()) throw new Error(`fonts-prepare: ${path} must be a regular file`);
      const data = readFileSync(path);
      if (data.length !== u.bytes || sha256(data) !== u.sha256) throw new Error(`fonts-prepare: ${u.name} does not match its upstream sha256 in SOURCES.json`);
      inputs.set(u.name, data);
    }
    const first = runAll(tool, jobs, inputs, run);
    const second = runAll(tool, jobs, inputs, run);
    for (const [file, data] of first) if (!data.equals(second.get(file))) throw new Error(`fonts-prepare: ${file} differs between two runs; the output is not deterministic`);
    // Every code point the upstream font maps inside the subset's range must survive, and nothing else.
    const coverage = jobs.map(job => {
      const expected = codepoints(readFont(inputs.get(job.upstream.name)).tables.get('cmap')).filter(code => inRanges(job.ranges, code));
      const shipped = fontDetails(first.get(job.entry.file)).codepoints;
      if (codepointsSha256(shipped) !== codepointsSha256(expected)) throw new Error(`fonts-prepare: ${job.entry.file} maps ${shipped.length} code points, the upstream font has ${expected.length} in its range`);
      return shipped;
    });
    for (const [i, job] of jobs.entries()) {
      const data = first.get(job.entry.file);
      writeFileSync(join(root, 'fonts', job.entry.file), data);
      Object.assign(job.entry, { subset: job.subset, arguments: job.args, bytes: data.length, sha256Shipped: sha256(data), codepoints: coverage[i].length, cmapSha256: codepointsSha256(coverage[i]) });
      log(`${job.entry.file.padEnd(34)} ${String(data.length).padStart(7)} bytes  ${sha256(data)}`);
    }
    sources.tool = { ...TOOL, options: OPTIONS, environment: ENVIRONMENT };
    writeFileSync(sourcesPath, `${JSON.stringify(sources, null, 2)}\n`);
    log(`Two runs gave byte-identical files. Wrote ${jobs.length} files and fonts/SOURCES.json. Now run npm run design-system:build.`);
    return 0;
  } catch (cause) {
    error(cause.message);
    return 2;
  }
}

/* c8 ignore next */
if (import.meta.main) process.exitCode = main(process.argv.slice(2));
