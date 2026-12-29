// CI-safe checks of the font preparation. CI has no fonttools, so these tests
// never run pyftsubset: they prove that the arguments recorded in
// fonts/SOURCES.json are exactly what scripts/fonts-prepare.mjs would run, and
// read the shipped files to confirm their axes, coverage and licence fields.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { codepointsSha256, fontDetails, inRanges, unicodeRanges } from '../scripts/font-metrics.mjs';
import { ENVIRONMENT, LAYOUT_FEATURES, main, OPTIONS, PACKAGE_DIR, plan, resolveTool, subsetArguments, TOOL, toolVersions, unicodesOption } from '../scripts/fonts-prepare.mjs';

const read = file => JSON.parse(readFileSync(join(PACKAGE_DIR, file), 'utf8'));
const manifest = read('components.manifest.json');
const sources = read('fonts/SOURCES.json');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const temps = [];
after(() => temps.forEach(dir => rmSync(dir, { recursive: true, force: true })));
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ob-prepare-test-'));
  temps.push(dir);
  return dir;
};
const shipped = new Map(sources.families.flatMap(f => f.files.map(entry => [entry.file, { family: f, entry, details: fontDetails(readFileSync(join(PACKAGE_DIR, 'fonts', entry.file))) }])));
const chars = text => [...text].map(c => c.codePointAt(0));

describe('font preparation record', () => {
  it('records the pinned tool, options and environment the script uses', () => {
    assert.deepEqual(sources.tool, { ...TOOL, options: OPTIONS, environment: ENVIRONMENT });
    assert.deepEqual(TOOL, { name: 'fonttools', command: 'pyftsubset', version: '4.69.1', brotli: '1.2.1' });
    for (const option of ['--flavor=woff2', '--no-hinting', '--name-IDs=*', '--no-recalc-timestamp', '--no-harfbuzz-repacker']) assert.ok(OPTIONS.includes(option), option);
    assert.equal(ENVIRONMENT.SOURCE_DATE_EPOCH, '0');
    // The features the design system uses: tabular-nums, and cv11 and ss01 on body.
    for (const feature of ['tnum', 'kern', 'liga', 'case', 'cv11', 'ss01']) assert.ok(LAYOUT_FEATURES.includes(feature), feature);
    const css = ['src/base.css', 'src/components.css', 'src/utilities.css'].map(f => readFileSync(join(PACKAGE_DIR, f), 'utf8')).join('\n');
    for (const m of css.matchAll(/font-feature-settings:\s*([^;]+);/g)) {
      for (const tag of m[1].matchAll(/"([a-z0-9]{4})"/g)) assert.ok(LAYOUT_FEATURES.includes(tag[1]), `${tag[1]} is used in CSS and kept`);
    }
    if (/tabular-nums/.test(css)) assert.ok(LAYOUT_FEATURES.includes('tnum'));
  });

  it('records for every shipped file exactly the arguments the script would run', () => {
    const jobs = plan(manifest, sources);
    assert.equal(jobs.length, shipped.size);
    for (const job of jobs) {
      assert.deepEqual(job.entry.arguments, job.args, job.entry.file);
      const subset = manifest.fonts.subsets.find(x => x.name === job.subset);
      assert.equal(job.entry.subset, subset.name);
      assert.deepEqual(job.args, [job.upstream.name, `--output-file=${job.entry.file}`, unicodesOption(subset.unicodeRange), ...OPTIONS]);
      assert.equal(job.args.filter(a => a.startsWith('--unicodes=')).length, 1);
    }
  });

  it('names each file after its family, style and subset, from the matching upstream file', () => {
    for (const { family, entry } of shipped.values()) {
      const face = manifest.fonts.families.find(f => f.family === family.family).faces.find(x => x.file === `fonts/${entry.file}`);
      assert.ok(face, entry.file);
      assert.equal(entry.subset, face.subset);
      assert.equal(/Italic/.test(entry.upstream), face.style === 'italic', `${entry.file} comes from the ${face.style} upstream file`);
    }
  });

  it('refuses bad names before they reach the command line', () => {
    const ok = { upstream: 'Font[wght].ttf', file: 'font-latin.woff2', unicodeRange: 'U+0041' };
    assert.deepEqual(subsetArguments(ok), ['Font[wght].ttf', '--output-file=font-latin.woff2', '--unicodes=U+0041', ...OPTIONS]);
    for (const bad of [{ upstream: '--help.ttf' }, { upstream: '../x.ttf' }, { upstream: 'x.woff2' }, { upstream: 'a/b.ttf' }, { file: '../x.woff2' }, { file: 'X.woff2' }, { file: '-o.woff2' }]) {
      assert.throws(() => subsetArguments({ ...ok, ...bad }), /fonts-prepare: bad file name/, JSON.stringify(bad));
    }
    const broken = structuredClone(sources);
    broken.families[0].files[0].upstream = 'Missing.ttf';
    assert.throws(() => plan(manifest, broken), /names unknown upstream file Missing\.ttf/);
    const extra = structuredClone(sources);
    extra.families[0].files.push({ ...extra.families[0].files[0], file: 'extra-latin.woff2' });
    assert.throws(() => plan(manifest, extra), /extra-latin\.woff2 is in SOURCES\.json but not in the manifest/);
    const noSubset = structuredClone(manifest);
    noSubset.fonts.subsets.pop();
    assert.throws(() => plan(noSubset, sources), /names unknown subset latin-ext/);
  });
});

describe('shipped font files', () => {
  it('keep the recorded axes, with the upstream ranges and defaults', () => {
    for (const { family, entry, details } of shipped.values()) {
      assert.deepEqual(Object.keys(details.axes).sort(), Object.keys(family.axes).sort(), entry.file);
      for (const [axis, [min, max]] of Object.entries(family.axes)) {
        assert.equal(details.axes[axis].min, min, `${entry.file} ${axis}`);
        assert.equal(details.axes[axis].max, max, `${entry.file} ${axis}`);
      }
    }
    const axes = file => shipped.get(file).details.axes;
    assert.deepEqual(Object.keys(axes('inter-latin.woff2')).sort(), ['opsz', 'wght']);
    assert.deepEqual(Object.keys(axes('fraunces-latin.woff2')).sort(), ['SOFT', 'WONK', 'opsz', 'wght']);
    assert.deepEqual(Object.keys(axes('plus-jakarta-sans-latin.woff2')), ['wght']);
    assert.equal(axes('fraunces-latin.woff2').WONK.default, 1, 'Fraunces keeps its upstream default instance');
  });

  it('map only code points of their subset, and exactly the recorded set', () => {
    for (const { entry, details } of shipped.values()) {
      const ranges = unicodeRanges(manifest.fonts.subsets.find(x => x.name === entry.subset).unicodeRange);
      const outside = details.codepoints.filter(code => !inRanges(ranges, code));
      assert.deepEqual(outside, [], `${entry.file} maps nothing outside ${entry.subset}`);
      assert.equal(details.codepoints.length, entry.codepoints, entry.file);
      assert.equal(codepointsSha256(details.codepoints), entry.cmapSha256, `${entry.file}: the code points the preparation checked against upstream`);
    }
  });

  it('cover the characters products need: digits, punctuation, the euro, and Romanian and Polish letters', () => {
    const latin = chars('AZaz09 .,;:!?\'"()[]{}@#%&*+-=/\\€–—“”‘’„«»…•·°©®™×÷±âîÂÎàéüßçñøå');
    const ext = chars('ăĂșȘțȚşŞţŢąĄćĆęĘłŁńŃśŚźŹżŻčČďěňřšťůžőű');
    const missing = (file, list) => list.filter(code => !shipped.get(file).details.codepoints.includes(code)).map(c => String.fromCodePoint(c));
    for (const base of ['inter', 'inter-italic', 'plus-jakarta-sans', 'fraunces', 'fraunces-italic']) {
      assert.deepEqual(missing(`${base}-latin.woff2`, latin), [], `${base}-latin`);
      assert.deepEqual(missing(`${base}-latin-ext.woff2`, ext), [], `${base}-latin-ext`);
    }
    // Arrows and the minus sign: in Inter and Plus Jakarta Sans. Fraunces has no arrows upstream.
    for (const base of ['inter', 'inter-italic', 'plus-jakarta-sans']) assert.deepEqual(missing(`${base}-latin.woff2`, chars('→←−')), [], base);
    assert.deepEqual(missing('fraunces-latin.woff2', chars('→')), ['→']);
  });

  it('keep the layout features the design system uses', () => {
    const features = file => shipped.get(file).details.features;
    for (const file of ['inter-latin.woff2', 'inter-italic-latin.woff2', 'plus-jakarta-sans-latin.woff2']) {
      for (const tag of ['tnum', 'kern', 'case']) assert.ok(features(file).includes(tag), `${file} ${tag}`);
    }
    for (const tag of ['cv11', 'ss01']) assert.ok(features('inter-latin.woff2').includes(tag), `inter-latin ${tag}`);
    for (const file of ['fraunces-latin.woff2', 'fraunces-italic-latin.woff2']) for (const tag of ['kern', 'liga']) assert.ok(features(file).includes(tag), `${file} ${tag}`);
    for (const { entry, details } of shipped.values()) {
      for (const tag of details.features) assert.ok(LAYOUT_FEATURES.includes(tag), `${entry.file} keeps only pinned features (${tag})`);
    }
  });

  it('keep the name records the OFL requires: copyright, licence and licence URL', () => {
    for (const { family, entry, details } of shipped.values()) {
      assert.match(details.copyright, /^Copyright 20\d\d The .+ Project Authors/, entry.file);
      assert.match(details.licence, /^This Font Software is licensed under the SIL Open Font License, Version 1\.1/, entry.file);
      assert.match(details.licenceUrl, /^https?:\/\/scripts\.sil\.org\/OFL$/, entry.file);
      assert.ok(details.family.startsWith(family.family), `${entry.file}: family ${details.family}`);
    }
  });
});

describe('fonts-prepare command', () => {
  const quiet = { log: () => {}, error: () => {} };
  const right = () => ({ fonttools: TOOL.version, brotli: TOOL.brotli });
  const FAKE_TOOL = () => '/opt/example/bin/pyftsubset';

  /** A package with one face in one subset, and an "upstream" file that is the shipped latin file itself. */
  function fixture() {
    const root = temp();
    mkdirSync(join(root, 'fonts'));
    const upstream = temp();
    const data = readFileSync(join(PACKAGE_DIR, 'fonts/inter-latin.woff2'));
    writeFileSync(join(upstream, 'InterVariable.ttf'), data);
    const m = { fonts: { subsets: [manifest.fonts.subsets[0]], families: [{ family: 'Inter', faces: [{ file: 'fonts/inter-latin.woff2', style: 'normal', weight: '100 900', subset: 'latin' }] }] } };
    const s = { tool: null, families: [{ family: 'Inter', upstream: [{ name: 'InterVariable.ttf', bytes: data.length, sha256: sha256(data) }], files: [{ file: 'inter-latin.woff2', upstream: 'InterVariable.ttf' }] }] };
    writeFileSync(join(root, 'components.manifest.json'), JSON.stringify(m));
    writeFileSync(join(root, 'fonts/SOURCES.json'), JSON.stringify(s));
    return { root, upstream, data };
  }
  // A stand-in for pyftsubset: writes the given bytes to --output-file in the work folder.
  const fakeRun = (calls, bytes) => (command, args, options) => {
    calls.push({ command, args, options });
    const out = args.find(a => a.startsWith('--output-file=')).slice('--output-file='.length);
    writeFileSync(join(options.cwd, out), typeof bytes === 'function' ? bytes(calls.length) : bytes);
  };

  it('runs every subset twice without a shell, in fresh folders, then writes the files and the record', () => {
    const { root, upstream, data } = fixture();
    const calls = [];
    const logs = [];
    assert.equal(main(['--upstream', upstream], { root, log: m => logs.push(m), error: m => assert.fail(m), run: fakeRun(calls, data), versions: right, findTool: FAKE_TOOL }), 0);
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].options.cwd, calls[1].options.cwd, 'two separate work folders');
    for (const call of calls) {
      assert.equal(call.command, '/opt/example/bin/pyftsubset', 'the resolved absolute path');
      assert.equal(call.options.shell, undefined, 'no shell');
      assert.equal(call.options.env.SOURCE_DATE_EPOCH, '0');
      assert.deepEqual(Object.keys(call.options.env).sort(), ['LC_ALL', 'PATH', 'PYTHONHASHSEED', 'SOURCE_DATE_EPOCH']);
      assert.deepEqual(call.args, subsetArguments({ upstream: 'InterVariable.ttf', file: 'inter-latin.woff2', unicodeRange: manifest.fonts.subsets[0].unicodeRange }));
    }
    assert.deepEqual(readFileSync(join(root, 'fonts/inter-latin.woff2')), data);
    const record = JSON.parse(readFileSync(join(root, 'fonts/SOURCES.json'), 'utf8'));
    assert.deepEqual(record.tool, sources.tool);
    const entry = record.families[0].files[0];
    assert.equal(entry.sha256Shipped, sha256(data));
    assert.equal(entry.bytes, data.length);
    assert.deepEqual(entry.arguments, calls[0].args);
    assert.equal(entry.cmapSha256, shipped.get('inter-latin.woff2').entry.cmapSha256);
    assert.match(logs.at(-1), /Two runs gave byte-identical files/);
  });

  it('stops before running anything on a wrong tool version, a changed upstream file or a bad name', () => {
    const cases = [
      ['old fonttools', f => ({ versions: () => ({ fonttools: '4.50.0', brotli: TOOL.brotli }) }), /needs fonttools 4\.69\.1 with brotli 1\.2\.1, found fonttools 4\.50\.0/],
      ['other brotli', f => ({ versions: () => ({ fonttools: TOOL.version, brotli: '1.1.0' }) }), /found fonttools 4\.69\.1 with brotli 1\.1\.0/],
      ['changed upstream', f => { writeFileSync(join(f.upstream, 'InterVariable.ttf'), Buffer.concat([f.data, Buffer.from('x')])); return {}; }, /InterVariable\.ttf does not match its upstream sha256/],
      ['same size, other bytes', f => { const b = Buffer.from(f.data); b[50] ^= 1; writeFileSync(join(f.upstream, 'InterVariable.ttf'), b); return {}; }, /does not match its upstream sha256/],
      ['missing upstream', f => { rmSync(join(f.upstream, 'InterVariable.ttf')); return {}; }, /ENOENT/],
      ['folder instead of file', f => { rmSync(join(f.upstream, 'InterVariable.ttf')); mkdirSync(join(f.upstream, 'InterVariable.ttf')); return {}; }, /must be a regular file/],
      ['path in an upstream name', f => { const p = join(f.root, 'fonts/SOURCES.json'); const s = JSON.parse(readFileSync(p, 'utf8')); s.families[0].upstream.push({ name: '../../etc/x.ttf', bytes: 1, sha256: 'x' }); writeFileSync(p, JSON.stringify(s)); return {}; }, /bad upstream file name/],
      ['upstream name twice', f => { const p = join(f.root, 'fonts/SOURCES.json'); const s = JSON.parse(readFileSync(p, 'utf8')); s.families[0].upstream.push(s.families[0].upstream[0]); writeFileSync(p, JSON.stringify(s)); return {}; }, /used twice/],
    ];
    for (const [label, setup, message] of cases) {
      const f = fixture();
      const calls = [];
      const errors = [];
      const options = setup(f);
      assert.equal(main(['--upstream', f.upstream], { root: f.root, log: () => {}, error: m => errors.push(m), run: fakeRun(calls, f.data), versions: right, findTool: FAKE_TOOL, ...options }), 2, label);
      assert.match(errors[0], message, label);
      assert.equal(calls.length, 0, `${label}: nothing ran`);
      assert.equal(JSON.parse(readFileSync(join(f.root, 'fonts/SOURCES.json'), 'utf8')).tool ?? null, null, `${label}: nothing recorded`);
    }
  });

  it('writes nothing when two runs differ or a subset loses or gains code points', () => {
    const ext = readFileSync(join(PACKAGE_DIR, 'fonts/inter-latin-ext.woff2'));
    const cases = [
      ['not deterministic', f => (n => (n === 1 ? f.data : Buffer.concat([f.data, Buffer.from([n])]))), /differs between two runs; the output is not deterministic/],
      ['wrong coverage', () => ext, /maps \d+ code points, the upstream font has \d+ in its range/],
    ];
    for (const [label, bytes, message] of cases) {
      const f = fixture();
      const errors = [];
      assert.equal(main(['--upstream', f.upstream], { root: f.root, log: () => {}, error: m => errors.push(m), run: fakeRun([], bytes(f)), versions: right, findTool: FAKE_TOOL }), 2, label);
      assert.match(errors[0], message, label);
      assert.throws(() => readFileSync(join(f.root, 'fonts/inter-latin.woff2')), /ENOENT/, `${label}: no font written`);
      assert.equal(JSON.parse(readFileSync(join(f.root, 'fonts/SOURCES.json'), 'utf8')).tool, null, `${label}: nothing recorded`);
    }
  });

  it('accepts only --upstream <folder>', () => {
    for (const argv of [[], ['--upstream'], ['x'], ['--upstream', 'a', 'b'], ['--other', 'a']]) {
      const errors = [];
      assert.equal(main(argv, { ...quiet, error: m => errors.push(m), versions: right, findTool: FAKE_TOOL, run: () => assert.fail('ran') }), 2, JSON.stringify(argv));
      assert.match(errors[0], /Usage: fonts-prepare\.mjs --upstream/);
    }
  });

  it('resolves pyftsubset once to an absolute executable regular file, and reads its versions from that file', () => {
    const bin = temp();
    const tool = join(bin, 'pyftsubset');
    writeFileSync(tool, '#!/opt/example/python\nprint("x")\n');
    chmodSync(tool, 0o755);
    const real = realpathSync(tool);
    // Relative and empty PATH entries are skipped (they would search the working folder).
    assert.equal(resolveTool({ env: { PATH: ['', '.', 'bin', temp(), bin].join(delimiter) } }), real);
    // A link is followed to its real file.
    const links = temp();
    symlinkSync(tool, join(links, 'pyftsubset'));
    assert.equal(resolveTool({ env: { PATH: links } }), real);
    // Not executable, a folder, or missing: refused.
    const noExec = temp();
    writeFileSync(join(noExec, 'pyftsubset'), '#!/opt/example/python\n');
    chmodSync(join(noExec, 'pyftsubset'), 0o644);
    const folder = temp();
    mkdirSync(join(folder, 'pyftsubset'));
    for (const PATH of [noExec, folder, temp(), '', undefined]) {
      assert.throws(() => resolveTool({ env: { PATH } }), /pyftsubset is not on PATH as an executable file\. Install fonttools \(Homebrew, see the studio Brewfile\)/, String(PATH));
    }
    const calls = [];
    const exec = (file, args, options) => { calls.push({ file, args, options }); return '4.69.1 1.2.1\n'; };
    assert.deepEqual(toolVersions(real, { env: { PATH: bin }, exec }), { fonttools: '4.69.1', brotli: '1.2.1' });
    assert.equal(calls[0].file, '/opt/example/python');
    assert.equal(calls[0].args[0], '-I', 'isolated mode: no imports from the working folder');
    assert.equal(calls[0].options.shell, undefined);
    assert.throws(() => toolVersions('pyftsubset', { exec }), /must be absolute/);
    writeFileSync(tool, 'no shebang\n');
    assert.throws(() => toolVersions(real, { exec }), /cannot find the interpreter/);
    writeFileSync(tool, '#!python\n');
    assert.throws(() => toolVersions(real, { exec }), /cannot find the interpreter/, 'a relative interpreter is refused');
  });

  it('uses the one resolved path for the version check and every run', () => {
    const { root, upstream, data } = fixture();
    const calls = [];
    const seen = [];
    let resolved = 0;
    const findTool = () => { resolved += 1; return '/opt/example/bin/pyftsubset'; };
    const versions = tool => { seen.push(tool); return right(); };
    assert.equal(main(['--upstream', upstream], { root, ...quiet, run: fakeRun(calls, data), versions, findTool }), 0);
    assert.equal(resolved, 1);
    assert.deepEqual(seen, ['/opt/example/bin/pyftsubset']);
    assert.deepEqual(calls.map(c => c.command), ['/opt/example/bin/pyftsubset', '/opt/example/bin/pyftsubset']);
    const errors = [];
    assert.equal(main(['--upstream', upstream], { root, ...quiet, error: m => errors.push(m), run: () => assert.fail('ran'), findTool: () => { throw new Error('fonts-prepare: pyftsubset is not on PATH as an executable file.'); } }), 2);
    assert.match(errors[0], /not on PATH/);
  });
});

