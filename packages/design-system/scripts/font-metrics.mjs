// Reads the few font tables the build and the tests need (head, hhea, OS/2,
// hmtx, cmap, fvar, name, and the feature lists of GSUB and GPOS) from a WOFF2 or TrueType file, with Node built-ins only
// (zlib's Brotli decoder for WOFF2). It never changes a font file.
//
// The build uses it to derive metric-compatible fallback faces: an @font-face
// for a local system font with size-adjust and ascent/descent/line-gap
// overrides, so text shifts less when the web font arrives.
//
//   node scripts/font-metrics.mjs <font file>...                 print the metrics as JSON
//   node scripts/font-metrics.mjs --record <name>=<file>...      write fonts/fallbacks.json
//
// --record reads a system font (for example Arial or Georgia from the
// operating system) and stores only its numbers in fonts/fallbacks.json, so
// the build is reproducible on a machine that does not have that font.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FONT_BYTES = 8 * 1024 * 1024;

// WOFF2 known-table tags, in the order the specification numbers them.
const KNOWN_TAGS = ('cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill')
  .match(/.{4}(?: |$)/g).map(tag => tag.slice(0, 4));

function fail(message) {
  throw new Error(`font: ${message}`);
}

function readBase128(buf, state) {
  let value = 0;
  for (let i = 0; i < 5; i += 1) {
    if (state.at >= buf.length) fail('truncated table directory');
    const byte = buf[state.at];
    state.at += 1;
    if (i === 0 && byte === 0x80) fail('bad UIntBase128 (leading zero)');
    if (value & 0xfe000000) fail('bad UIntBase128 (overflow)');
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return value >>> 0;
  }
  return fail('bad UIntBase128 (too long)');
}

/** The tables of a WOFF2 file: Map(tag -> Buffer). Transformed tables (glyf, loca, hmtx) are returned transformed, with `transformed` set. */
export function readWoff2(buf) {
  return guarded(() => woff2Tables(buf));
}

function woff2Tables(buf) {
  if (buf.length < 48 || buf.toString('latin1', 0, 4) !== 'wOF2') fail('not a WOFF2 file');
  const flavor = buf.toString('latin1', 4, 8);
  if (flavor === 'ttcf') fail('font collections are not supported');
  const numTables = buf.readUInt16BE(12);
  const compressedSize = buf.readUInt32BE(20);
  const state = { at: 48 };
  const entries = [];
  for (let i = 0; i < numTables; i += 1) {
    if (state.at >= buf.length) fail('truncated table directory');
    const flags = buf[state.at];
    state.at += 1;
    let tag;
    if ((flags & 0x3f) === 0x3f) {
      if (state.at + 4 > buf.length) fail('truncated table directory');
      tag = buf.toString('latin1', state.at, state.at + 4);
      state.at += 4;
    } else {
      tag = KNOWN_TAGS[flags & 0x3f];
    }
    const version = flags >> 6;
    const origLength = readBase128(buf, state);
    // glyf and loca are transformed at version 0; every other table at a non-zero version.
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    const length = transformed ? readBase128(buf, state) : origLength;
    entries.push({ tag, length, transformed });
  }
  if (state.at + compressedSize > buf.length) fail('truncated compressed data');
  const data = brotliDecompressSync(buf.subarray(state.at, state.at + compressedSize), { maxOutputLength: 64 * 1024 * 1024 });
  const tables = new Map();
  let offset = 0;
  for (const e of entries) {
    if (offset + e.length > data.length) fail(`table ${e.tag} runs past the data`);
    tables.set(e.tag, Object.assign(data.subarray(offset, offset + e.length), { transformed: e.transformed }));
    offset += e.length;
  }
  return { flavor, tables };
}

/** The tables of a TrueType or OpenType file: Map(tag -> Buffer). */
export function readSfnt(buf) {
  return guarded(() => sfntTables(buf));
}

function sfntTables(buf) {
  if (buf.length < 12) fail('not a TrueType or OpenType file');
  const flavor = buf.toString('latin1', 0, 4);
  if (flavor !== '\0\x01\0\0' && flavor !== 'OTTO' && flavor !== 'true') fail('not a TrueType or OpenType file');
  const numTables = buf.readUInt16BE(4);
  if (12 + numTables * 16 > buf.length) fail('truncated table directory');
  const tables = new Map();
  for (let i = 0; i < numTables; i += 1) {
    const at = 12 + i * 16;
    const tag = buf.toString('latin1', at, at + 4);
    const offset = buf.readUInt32BE(at + 8);
    const length = buf.readUInt32BE(at + 12);
    if (offset + length > buf.length) fail(`table ${tag} runs past the file`);
    tables.set(tag, buf.subarray(offset, offset + length));
  }
  return { flavor, tables };
}

/** Run a parser step; any error (a RangeError from a short buffer, a Brotli error) gets the "font:" prefix. */
function guarded(run) {
  try {
    return run();
  } catch (cause) {
    if (String(cause?.message).startsWith('font: ')) throw cause;
    throw new Error(`font: damaged or unsupported file (${cause?.message ?? cause})`, { cause });
  }
}

/** Read a WOFF2 or sfnt font into its tables. */
export function readFont(buf) {
  return guarded(() => readFontTables(buf));
}

function readFontTables(buf) {
  if (!Buffer.isBuffer(buf)) fail('expected a Buffer');
  if (buf.length > MAX_FONT_BYTES) fail('file is larger than 8 MB');
  return buf.toString('latin1', 0, 4) === 'wOF2' ? woff2Tables(buf) : sfntTables(buf);
}

function table(tables, tag) {
  const t = tables.get(tag);
  if (!t) fail(`missing ${tag} table`);
  return t;
}

/** The Unicode cmap subtable the readers use: format 12 if there is one, else format 4 (platform 3 or 0). */
function unicodeSubtable(cmap) {
  const count = cmap.readUInt16BE(2);
  const subtables = [];
  for (let i = 0; i < count; i += 1) {
    const platform = cmap.readUInt16BE(4 + i * 8);
    const encoding = cmap.readUInt16BE(6 + i * 8);
    const offset = cmap.readUInt32BE(8 + i * 8);
    subtables.push({ platform, encoding, offset, format: cmap.readUInt16BE(offset) });
  }
  const pick = subtables.find(s => s.format === 12 && (s.platform === 3 || s.platform === 0))
    ?? subtables.find(s => s.format === 4 && (s.platform === 3 || s.platform === 0));
  if (!pick) return fail('no Unicode cmap subtable (format 4 or 12)');
  return pick;
}

/** Map a code point to a glyph id with the cmap table (format 4 or 12, Windows Unicode). */
export function glyphMapper(cmap) {
  const pick = unicodeSubtable(cmap);
  const o = pick.offset;
  if (pick.format === 12) {
    const groups = cmap.readUInt32BE(o + 12);
    return code => {
      for (let g = 0; g < groups; g += 1) {
        const at = o + 16 + g * 12;
        const start = cmap.readUInt32BE(at);
        if (code >= start && code <= cmap.readUInt32BE(at + 4)) return cmap.readUInt32BE(at + 8) + code - start;
      }
      return 0;
    };
  }
  const segX2 = cmap.readUInt16BE(o + 6);
  const ends = o + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const ranges = deltas + segX2;
  return code => {
    for (let s = 0; s < segX2; s += 2) {
      if (code > cmap.readUInt16BE(ends + s)) continue;
      const start = cmap.readUInt16BE(starts + s);
      if (code < start) return 0;
      const delta = cmap.readInt16BE(deltas + s);
      const range = cmap.readUInt16BE(ranges + s);
      if (range === 0) return (code + delta) & 0xffff;
      const glyph = cmap.readUInt16BE(ranges + s + range + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
}

const MAX_CODEPOINTS = 0x30000;
const UNICODE_RANGE = /^U\+([0-9A-F]{4,6})(?:-([0-9A-F]{4,6}))?$/;

/**
 * Parse a unicode-range as the manifest writes it ("U+0000-00FF, U+0131"):
 * upper-case hex, four to six digits, no wildcards, ascending and not
 * overlapping. Returns [[start, end], ...].
 */
export function unicodeRanges(text) {
  if (typeof text !== 'string' || text.length > 2000) fail('unicode-range must be a string of at most 2000 characters');
  let last = -1;
  return text.split(', ').map(item => {
    const m = UNICODE_RANGE.exec(item);
    if (!m) fail(`bad unicode-range item ${JSON.stringify(item.slice(0, 40))}`);
    const start = parseInt(m[1], 16);
    const end = m[2] === undefined ? start : parseInt(m[2], 16);
    if (end < start || end > 0x10ffff || start <= last) fail(`unicode-range item ${item} is out of order, reversed or beyond U+10FFFF`);
    last = end;
    return [start, end];
  });
}

/** True when a code point is inside one of the ranges. */
export const inRanges = (ranges, code) => ranges.some(([start, end]) => code >= start && code <= end);

/** A stable fingerprint of a code point list: sha256 of the upper-case hex values joined by commas. */
export const codepointsSha256 = list => createHash('sha256').update(list.map(c => c.toString(16).toUpperCase()).join(',')).digest('hex');

/** Every code point the cmap maps to a glyph, ascending (the same Unicode subtable glyphMapper reads). */
export function codepoints(cmap) {
  return guarded(() => {
    const { format, offset: o } = unicodeSubtable(cmap);
    // Spans of [start, end, glyph(code)], in file order. The specification
    // requires ascending, non-overlapping groups and segments; anything else is
    // refused, and the total width is capped before any code point is visited.
    const spans = [];
    if (format === 12) {
      const groups = cmap.readUInt32BE(o + 12);
      if (groups > MAX_CODEPOINTS) fail('too many cmap groups');
      for (let g = 0; g < groups; g += 1) {
        const at = o + 16 + g * 12;
        const start = cmap.readUInt32BE(at);
        const first = cmap.readUInt32BE(at + 8);
        spans.push([start, cmap.readUInt32BE(at + 4), code => first + code - start]);
      }
    } else {
      const segX2 = cmap.readUInt16BE(o + 6);
      const ends = o + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const start = cmap.readUInt16BE(starts + s);
        const delta = cmap.readInt16BE(deltas + s);
        const range = cmap.readUInt16BE(ranges + s);
        const at = ranges + s + range;
        spans.push([start, cmap.readUInt16BE(ends + s), range === 0
          ? code => (code + delta) & 0xffff
          : code => { const glyph = cmap.readUInt16BE(at + (code - start) * 2); return glyph === 0 ? 0 : (glyph + delta) & 0xffff; }]);
      }
    }
    let last = -1;
    let total = 0;
    for (const [start, end] of spans) {
      if (end < start || end > 0x10ffff) fail('bad cmap range');
      if (start <= last) fail('cmap ranges overlap or are out of order');
      if (end - start > MAX_CODEPOINTS) fail('cmap range too large');
      total += end - start + 1;
      if (total > MAX_CODEPOINTS) fail('too many code points');
      last = end;
    }
    const found = [];
    for (const [start, end, glyphOf] of spans) {
      for (let code = start; code <= end; code += 1) if (code !== 0xffff && glyphOf(code)) found.push(code);
    }
    return found;
  });
}

/** OpenType layout feature tags in a GSUB or GPOS table, sorted and without repeats. */
export function featureTags(layout) {
  if (!layout) return [];
  return guarded(() => {
    const list = layout.readUInt16BE(6);
    const tags = new Set();
    for (let i = 0; i < layout.readUInt16BE(list); i += 1) tags.add(layout.toString('latin1', list + 2 + i * 6, list + 6 + i * 6));
    return [...tags].sort();
  });
}

/**
 * What a shipped file holds, for the coverage tests: the name records the OFL
 * requires (copyright, licence, licence URL), the family, the axes, the
 * layout features and every mapped code point.
 */
export function fontDetails(buf) {
  return guarded(() => {
    const { tables } = readFontTables(buf);
    const name = table(tables, 'name');
    return {
      family: nameRecord(name, 16) ?? nameRecord(name, 1),
      copyright: nameRecord(name, 0),
      licence: nameRecord(name, 13),
      licenceUrl: nameRecord(name, 14),
      axes: fvarAxes(tables.get('fvar')),
      features: [...new Set([...featureTags(tables.get('GSUB')), ...featureTags(tables.get('GPOS'))])].sort(),
      codepoints: codepoints(table(tables, 'cmap')),
    };
  });
}

// English letter frequencies (per cent, rounded) plus the word space: the text
// the size-adjust ratio is weighted by, as fallback-metric tools usually do.
export const FREQUENCIES = {
  ' ': 18.3, e: 10.2, t: 7.5, a: 6.5, o: 6.2, i: 5.7, n: 5.7, s: 5.3, r: 5.0, h: 4.9, l: 3.3, d: 3.3, u: 2.3, c: 2.2,
  m: 2.0, f: 1.8, w: 1.7, g: 1.6, y: 1.6, p: 1.5, b: 1.3, v: 0.8, k: 0.6, x: 0.1, j: 0.1, q: 0.1, z: 0.1,
};

/** Advance width of a glyph from hmtx (plain, or WOFF2-transformed: the advances come first either way). */
export function advance(hmtx, numHMetrics, glyph) {
  const transformed = hmtx.transformed === true;
  const index = Math.min(glyph, numHMetrics - 1);
  return transformed ? hmtx.readUInt16BE(1 + index * 2) : hmtx.readUInt16BE(index * 4);
}

function nameRecord(name, id) {
  const count = name.readUInt16BE(2);
  const storage = name.readUInt16BE(4);
  let fallback = null;
  for (let i = 0; i < count; i += 1) {
    const at = 6 + i * 12;
    const [platform, , , nameId, length, offset] = [0, 2, 4, 6, 8, 10].map(d => name.readUInt16BE(at + d));
    if (nameId !== id) continue;
    const bytes = name.subarray(storage + offset, storage + offset + length);
    if (platform === 3 || platform === 0) {
      const swapped = Buffer.from(bytes);
      return swapped.swap16().toString('utf16le');
    }
    fallback ??= bytes.toString('latin1');
  }
  return fallback;
}

function fvarAxes(fvar) {
  if (!fvar) return {};
  const offset = fvar.readUInt16BE(4);
  const count = fvar.readUInt16BE(8);
  const size = fvar.readUInt16BE(10);
  const fixed = at => fvar.readInt32BE(at) / 65536;
  const axes = {};
  for (let i = 0; i < count; i += 1) {
    const at = offset + i * size;
    axes[fvar.toString('latin1', at, at + 4)] = { min: fixed(at + 4), default: fixed(at + 8), max: fixed(at + 12) };
  }
  return axes;
}

/** The metrics of a font file at its default instance. */
export function fontMetrics(buf) {
  return guarded(() => metricsOf(buf));
}

function metricsOf(buf) {
  const { tables } = readFontTables(buf);
  const head = table(tables, 'head');
  const hhea = table(tables, 'hhea');
  const os2 = table(tables, 'OS/2');
  const hmtx = table(tables, 'hmtx');
  const name = tables.get('name');
  const unitsPerEm = head.readUInt16BE(18);
  const numHMetrics = hhea.readUInt16BE(34);
  const glyphOf = glyphMapper(table(tables, 'cmap'));
  let total = 0;
  let weights = 0;
  for (const [char, weight] of Object.entries(FREQUENCIES)) {
    const glyph = glyphOf(char.codePointAt(0));
    if (!glyph) fail(`no glyph for ${JSON.stringify(char)}`);
    total += advance(hmtx, numHMetrics, glyph) * weight;
    weights += weight;
  }
  return {
    family: name ? nameRecord(name, 16) ?? nameRecord(name, 1) : null,
    version: name ? nameRecord(name, 5) : null,
    unitsPerEm,
    ascender: hhea.readInt16BE(4),
    descender: hhea.readInt16BE(6),
    lineGap: hhea.readInt16BE(8),
    xAvgCharWidth: os2.readInt16BE(2),
    capHeight: os2.readUInt16BE(0) >= 2 && os2.length >= 90 ? os2.readInt16BE(88) : null,
    averageAdvance: Math.round((total / weights) * 100) / 100,
    axes: fvarAxes(tables.get('fvar')),
  };
}

const percent = value => `${(Math.round(value * 10000) / 100).toFixed(2)}%`;

/**
 * Overrides for a local fallback face so it takes the web font's space:
 * size-adjust scales the fallback to the web font's average advance, then the
 * web font's vertical metrics are expressed relative to the adjusted size.
 */
const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Throw unless metrics are plain finite numbers in a sane range for their units per em. */
export function checkMetrics(m) {
  if (m === null || typeof m !== 'object' || !finite(m.unitsPerEm, 16, 16384) || !Number.isInteger(m.unitsPerEm)) fail('metrics need unitsPerEm, an integer from 16 to 16384');
  const em = m.unitsPerEm;
  const ok = finite(m.averageAdvance, 1, 4 * em) && finite(m.ascender, 0, 4 * em) && finite(m.descender, -4 * em, 0) && finite(m.lineGap, 0, 4 * em);
  if (!ok) fail('metrics need finite numbers: averageAdvance, ascender, descender and lineGap within four em');
  return m;
}

export function fallbackOverrides(web, fallback) {
  checkMetrics(web);
  checkMetrics(fallback);
  const scale = (web.averageAdvance / web.unitsPerEm) / (fallback.averageAdvance / fallback.unitsPerEm);
  return {
    sizeAdjust: percent(scale),
    ascentOverride: percent(web.ascender / web.unitsPerEm / scale),
    descentOverride: percent(Math.abs(web.descender) / web.unitsPerEm / scale),
    lineGapOverride: percent(web.lineGap / web.unitsPerEm / scale),
  };
}

/** Parse the command line. */
export function parseArgs(argv) {
  if (argv[0] === '--record') {
    const pairs = argv.slice(1).map(arg => {
      const eq = arg.indexOf('=');
      if (eq < 1 || eq === arg.length - 1) throw new TypeError(`Expected <name>=<file>, got ${arg}`);
      const key = arg.slice(0, eq);
      if (!/^[A-Za-z][\w ]{0,40}$/.test(key)) throw new TypeError(`Bad fallback name: ${key}`);
      return [key, arg.slice(eq + 1)];
    });
    if (!pairs.length) throw new TypeError('Usage: font-metrics.mjs --record <name>=<file>...');
    return { record: pairs };
  }
  if (!argv.length) throw new TypeError('Usage: font-metrics.mjs <font file>... | --record <name>=<file>...');
  return { files: argv };
}

const RECORDED = ['unitsPerEm', 'ascender', 'descender', 'lineGap', 'averageAdvance'];
const DESCRIPTION = 'Inputs for the metric-compatible fallback faces. "fonts": the local reference fonts, read with scripts/font-metrics.mjs --record: their name and version string and their metrics (no font data, no paths). "web": the average advance of each shipped family at the size and weight it is mostly used at. The build takes the vertical metrics from the shipped files and derives the overrides.';

export function main(argv = [], { root = PACKAGE_DIR, log = console.log, error = console.error, read = readFileSync, write = writeFileSync } = {}) {
  try {
    const args = parseArgs(argv);
    if (args.files) {
      log(JSON.stringify(Object.fromEntries(args.files.map(f => [f, fontMetrics(read(f))])), null, 2));
      return 0;
    }
    const recorded = Object.fromEntries(args.record.map(([key, file]) => {
      const m = fontMetrics(read(file));
      return [key, { family: m.family, version: m.version, ...Object.fromEntries(RECORDED.map(k => [k, m[k]])) }];
    }));
    const out = join(root, 'fonts', 'fallbacks.json');
    // Only a missing file starts fresh; unreadable or invalid JSON stops before anything is written.
    let previous = {};
    let text = null;
    try {
      text = read(out, 'utf8');
    } catch (cause) {
      if (cause?.code !== 'ENOENT') throw new Error(`cannot read ${out}: ${cause.message}`);
    }
    if (text !== null) {
      try {
        previous = JSON.parse(text);
      } catch (cause) {
        throw new Error(`${out} is not valid JSON (${cause.message}); fix or remove it, nothing was written`);
      }
      if (previous === null || typeof previous !== 'object' || Array.isArray(previous)) throw new Error(`${out} is not a JSON object; nothing was written`);
    }
    const data = { description: DESCRIPTION, fonts: { ...previous.fonts, ...recorded }, web: previous.web ?? {} };
    write(out, `${JSON.stringify(data, null, 2)}\n`);
    log(`Wrote ${out}`);
    return 0;
  } catch (cause) {
    error(cause.message);
    return 2;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
