import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { advance, codepoints, codepointsSha256, fallbackOverrides, featureTags, fontDetails, fontMetrics, glyphMapper, inRanges, main, PACKAGE_DIR, parseArgs, readFont, readSfnt, readWoff2, unicodeRanges } from '../scripts/font-metrics.mjs';

const inter = readFileSync(join(PACKAGE_DIR, 'fonts/inter-latin.woff2'));
const fraunces = readFileSync(join(PACKAGE_DIR, 'fonts/fraunces-latin.woff2'));

/** Pack tables into a plain sfnt (TrueType) file, 4-byte aligned. */
function makeSfnt(tables, flavor = '\0\x01\0\0') {
  const entries = [...tables];
  const headerSize = 12 + entries.length * 16;
  const header = Buffer.alloc(headerSize);
  header.write(flavor, 0, 'latin1');
  header.writeUInt16BE(entries.length, 4);
  const bodies = [];
  let offset = headerSize;
  entries.forEach(([tag, data], i) => {
    header.write(tag, 12 + i * 16, 'latin1');
    header.writeUInt32BE(offset, 12 + i * 16 + 8);
    header.writeUInt32BE(data.length, 12 + i * 16 + 12);
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
    data.copy(padded);
    bodies.push(padded);
    offset += padded.length;
  });
  return Buffer.concat([header, ...bodies]);
}

const u16 = values => Buffer.concat(values.map(v => { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff); return b; }));
const u32 = values => Buffer.concat(values.map(v => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; }));

/** A cmap table with one Windows subtable. */
function cmapWith(encoding, subtable) {
  return Buffer.concat([u16([0, 1, 3, encoding]), u32([12]), subtable]);
}

describe('font tables', () => {
  it('reads the shipped WOFF2 files: units, vertical metrics, axes and names', () => {
    const m = fontMetrics(inter);
    assert.equal(m.family, 'Inter Variable');
    assert.match(m.version, /^Version 4\.001/);
    assert.equal(m.unitsPerEm, 2048);
    assert.deepEqual([m.ascender, m.descender, m.lineGap], [1984, -494, 0]);
    assert.deepEqual(m.axes.wght, { min: 100, default: 400, max: 900 });
    assert.deepEqual(m.axes.opsz, { min: 14, default: 14, max: 32 });
    assert.ok(m.averageAdvance > 900 && m.averageAdvance < 1100);
    const f = fontMetrics(fraunces);
    assert.equal(f.family, 'Fraunces');
    assert.equal(f.unitsPerEm, 2000);
    assert.deepEqual(Object.keys(f.axes).sort(), ['SOFT', 'WONK', 'opsz', 'wght']);
    const italic = fontMetrics(readFileSync(join(PACKAGE_DIR, 'fonts/inter-italic-latin.woff2')));
    assert.equal(italic.unitsPerEm, 2048);
  });

  it('gives the same metrics for the same tables packed as TrueType', () => {
    const { flavor, tables } = readWoff2(inter);
    assert.equal(flavor, '\0\x01\0\0');
    assert.equal(tables.get('glyf').transformed, true);
    const plain = new Map([...tables].filter(([tag]) => tag !== 'glyf' && tag !== 'loca'));
    const sfnt = makeSfnt(plain);
    assert.deepEqual(fontMetrics(sfnt), fontMetrics(inter));
    assert.deepEqual([...readSfnt(sfnt).tables.keys()].sort(), [...plain.keys()].sort());
    assert.equal(readFont(makeSfnt(plain, 'OTTO')).flavor, 'OTTO');
    // Without a name table there is no family or version; without OS/2 there are no metrics.
    const nameless = new Map(plain);
    nameless.delete('name');
    assert.equal(fontMetrics(makeSfnt(nameless)).family, null);
    const noOs2 = new Map(plain);
    noOs2.delete('OS/2');
    assert.throws(() => fontMetrics(makeSfnt(noOs2)), /missing OS\/2 table/);
  });

  it('reads advances from plain and WOFF2-transformed hmtx tables', () => {
    const plain = u16([500, 10, 600, 20]);
    assert.equal(advance(plain, 2, 0), 500);
    assert.equal(advance(plain, 2, 1), 600);
    assert.equal(advance(plain, 2, 7), 600, 'glyphs past numberOfHMetrics take the last advance');
    const transformed = Object.assign(Buffer.concat([Buffer.from([0]), u16([700, 800])]), { transformed: true });
    assert.equal(advance(transformed, 2, 0), 700);
    assert.equal(advance(transformed, 2, 5), 800);
  });

  it('maps code points through cmap format 4 (deltas and glyph arrays) and format 12', () => {
    // Segments: A-C through the glyph array, a-b by delta, then the 0xFFFF terminator.
    const segX2 = 6;
    const format4 = Buffer.concat([u16([4, 0, 0, segX2, 0, 0, 0]), u16([0x43, 0x62, 0xffff]), u16([0]), u16([0x41, 0x61, 0xffff]), u16([0, -0x5f, 1]), u16([6, 0, 0]), u16([10, 0, 12])]);
    const map4 = glyphMapper(cmapWith(1, format4));
    assert.deepEqual([0x40, 0x41, 0x42, 0x43, 0x50, 0x61, 0x62, 0x63].map(map4), [0, 10, 0, 12, 0, 2, 3, 0]);
    const format12 = Buffer.concat([u16([12, 0]), u32([40, 0, 2]), u32([0x20, 0x7e, 3]), u32([0x1f600, 0x1f601, 900])]);
    const map12 = glyphMapper(cmapWith(10, format12));
    assert.deepEqual([0x1f, 0x20, 0x61, 0x7e, 0x7f, 0x1f601].map(map12), [0, 3, 68, 97, 0, 901]);
    const symbol = Buffer.concat([u16([0, 1, 3, 0]), u32([12]), u16([6, 0, 0, 0, 0])]);
    assert.throws(() => glyphMapper(symbol), /no Unicode cmap subtable/);
  });

  it('refuses damaged or unsupported files with a clear error', () => {
    const woff2 = Buffer.from(inter);
    const cases = [
      ['not a Buffer', () => readFont('wOF2'), /expected a Buffer/],
      ['over 8 MB', () => readFont(Buffer.alloc(8 * 1024 * 1024 + 1)), /larger than 8 MB/],
      ['short WOFF2', () => readWoff2(Buffer.from('wOF2')), /not a WOFF2 file/],
      ['collection', () => { const b = Buffer.from(woff2); b.write('ttcf', 4, 'latin1'); return readWoff2(b); }, /collections are not supported/],
      ['truncated directory', () => readWoff2(woff2.subarray(0, 52)), /truncated/],
      ['leading zero in UIntBase128', () => { const b = Buffer.from(woff2); b[49] = 0x80; return readWoff2(b); }, /UIntBase128/],
      ['compressed data past the end', () => { const b = Buffer.from(woff2); b.writeUInt32BE(0x7fffffff, 20); return readWoff2(b); }, /truncated compressed data/],
      ['unknown sfnt', () => readSfnt(Buffer.from('abcdefghijklmnop')), /not a TrueType or OpenType file/],
      ['short sfnt', () => readSfnt(Buffer.from('abc')), /not a TrueType or OpenType file/],
      ['sfnt directory past the end', () => { const b = Buffer.alloc(12); b.write('true', 0, 'latin1'); b.writeUInt16BE(4, 4); return readSfnt(b); }, /truncated table directory/],
      ['sfnt table past the end', () => { const b = makeSfnt(new Map([['head', Buffer.alloc(54)]])); b.writeUInt32BE(9999, 12 + 12); return readSfnt(b); }, /runs past the file/],
      ['missing head', () => fontMetrics(makeSfnt(new Map([['hhea', Buffer.alloc(36)]]))), /missing head table/],
    ];
    for (const [label, run, error] of cases) assert.throws(run, error, label);
  });

  it('prefixes every parser error with "font:", including short tables and broken Brotli data', () => {
    const { tables } = readWoff2(inter);
    const plain = new Map([...tables].filter(([tag]) => tag !== 'glyf' && tag !== 'loca'));
    plain.set('cmap', Buffer.alloc(2));
    assert.throws(() => fontMetrics(makeSfnt(plain)), /^Error: font: damaged or unsupported file \(/);
    const shortHead = new Map(plain);
    shortHead.set('head', Buffer.alloc(4));
    assert.throws(() => fontMetrics(makeSfnt(shortHead)), /^Error: font: /);
    const broken = Buffer.from(inter);
    for (let i = 200; i < 400; i += 1) broken[i] = 0xff;
    assert.throws(() => readWoff2(broken), /^Error: font: /);
    assert.throws(() => readFont(broken), /^Error: font: /);
    assert.throws(() => readSfnt(Buffer.from('true')), /^Error: font: not a TrueType/);
  });

  it('refuses a font with no glyph for the weighting text', () => {
    const { tables } = readWoff2(inter);
    const empty = Buffer.concat([u16([12, 0]), u32([28, 0, 1]), u32([0x4e00, 0x4e01, 5])]);
    const plain = new Map([...tables].filter(([tag]) => tag !== 'glyf' && tag !== 'loca'));
    plain.set('cmap', cmapWith(10, empty));
    assert.throws(() => fontMetrics(makeSfnt(plain)), /no glyph for " "/);
  });
});

describe('coverage readers', () => {
  it('lists every mapped code point for cmap format 4 and format 12, skipping unmapped ones and U+FFFF', () => {
    const segX2 = 6;
    const format4 = Buffer.concat([u16([4, 0, 0, segX2, 0, 0, 0]), u16([0x43, 0x62, 0xffff]), u16([0]), u16([0x41, 0x61, 0xffff]), u16([0, -0x5f, 1]), u16([6, 0, 0]), u16([10, 0, 12])]);
    assert.deepEqual(codepoints(cmapWith(1, format4)), [0x41, 0x43, 0x61, 0x62]);
    const format12 = Buffer.concat([u16([12, 0]), u32([40, 0, 2]), u32([0x20, 0x22, 3]), u32([0x1f600, 0x1f601, 900])]);
    assert.deepEqual(codepoints(cmapWith(10, format12)), [0x20, 0x21, 0x22, 0x1f600, 0x1f601]);
    // Subtables of other platforms are ignored.
    const mac = Buffer.concat([u16([0, 2, 1, 0]), u32([20]), u16([3, 1]), u32([20]), format12]);
    assert.deepEqual(codepoints(mac), [0x20, 0x21, 0x22, 0x1f600, 0x1f601]);
  });

  it('refuses cmap ranges that are reversed, beyond Unicode or too large to list', () => {
    const group = (start, end) => cmapWith(10, Buffer.concat([u16([12, 0]), u32([28, 0, 1]), u32([start, end, 1])]));
    assert.throws(() => codepoints(group(0x50, 0x40)), /^Error: font: bad cmap range/);
    assert.throws(() => codepoints(group(0x10fff0, 0x110005)), /bad cmap range/);
    assert.throws(() => codepoints(group(0, 0x40000)), /cmap range too large/);
    const many = cmapWith(10, Buffer.concat([u16([12, 0]), u32([16 + 12 * 8, 0, 8]), ...Array.from({ length: 8 }, (_, i) => u32([i * 0x20000, i * 0x20000 + 0x1ffff, 1]))]));
    assert.throws(() => codepoints(many), /too many code points/);
    assert.throws(() => codepoints(Buffer.alloc(2)), /^Error: font: damaged or unsupported file/);
    // Overlapping or unsorted groups are refused before any code point is visited.
    const groups = list => cmapWith(10, Buffer.concat([u16([12, 0]), u32([16 + 12 * list.length, 0, list.length]), ...list.map(([a, b]) => u32([a, b, 1]))]));
    const started = performance.now();
    assert.throws(() => codepoints(groups(Array.from({ length: 1000 }, () => [0, 0x2ffff]))), /cmap ranges overlap or are out of order/);
    assert.throws(() => codepoints(groups(Array.from({ length: 1000 }, (_, i) => [i * 10, i * 10 + 0x2000]))), /overlap or are out of order/);
    assert.throws(() => codepoints(groups([[0x100, 0x1ff], [0x41, 0x5a]])), /out of order/);
    assert.throws(() => codepoints(groups(Array.from({ length: 1000 }, (_, i) => [i * 0x400, i * 0x400 + 0x3ff]))), /too many code points/, 'total width is capped');
    assert.ok(performance.now() - started < 300, `${Math.round(performance.now() - started)} ms`);
    // Format 4 segments follow the same rule.
    const overlapping4 = Buffer.concat([u16([4, 0, 0, 6, 0, 0, 0]), u16([0x5a, 0x50, 0xffff]), u16([0]), u16([0x41, 0x45, 0xffff]), u16([0, 0, 1]), u16([0, 0, 0])]);
    assert.throws(() => codepoints(cmapWith(1, overlapping4)), /overlap or are out of order/);
    // The enumeration agrees with the per-code-point mapper on a real file.
    const { tables } = readWoff2(inter);
    const map = glyphMapper(tables.get('cmap'));
    const list = codepoints(tables.get('cmap'));
    assert.ok(list.length > 200 && list.every(code => map(code) > 0));
    assert.deepEqual(list, [...list].sort((x, y) => x - y));
  });

  it('reads layout feature tags from GSUB and GPOS', () => {
    const layout = Buffer.concat([u16([1, 0, 0, 10, 0]), u16([3]), Buffer.from('tnum'), u16([0]), Buffer.from('kern'), u16([0]), Buffer.from('tnum'), u16([0])]);
    assert.deepEqual(featureTags(layout), ['kern', 'tnum']);
    assert.deepEqual(featureTags(undefined), []);
    assert.throws(() => featureTags(Buffer.alloc(3)), /^Error: font: /);
  });

  it('reports the OFL name fields, axes, features and coverage of a shipped file', () => {
    const d = fontDetails(inter);
    assert.equal(d.family, 'Inter Variable');
    assert.match(d.copyright, /^Copyright 2016 The Inter Project Authors/);
    assert.match(d.licence, /SIL Open Font License, Version 1\.1/);
    assert.match(d.licenceUrl, /scripts\.sil\.org\/OFL/);
    assert.deepEqual(Object.keys(d.axes).sort(), ['opsz', 'wght']);
    assert.ok(d.features.includes('tnum') && d.features.includes('kern'));
    assert.ok(d.codepoints.includes(0x41) && !d.codepoints.includes(0x219));
    const { tables } = readWoff2(inter);
    const nameless = new Map([...tables].filter(([tag]) => !['glyf', 'loca', 'name'].includes(tag)));
    assert.throws(() => fontDetails(makeSfnt(nameless)), /missing name table/);
  });

  it('parses the strict manifest unicode-range form and nothing else', () => {
    assert.deepEqual(unicodeRanges('U+0000-00FF, U+0131, U+10FFFF'), [[0, 0xff], [0x131, 0x131], [0x10ffff, 0x10ffff]]);
    for (const bad of ['', 'U+00FF-0000', 'U+0041, U+0041', 'U+0100, U+0041', 'U+0000-00FF,U+0131', 'u+0041', 'U+41', 'U+00??', 'U+0041 ', 'U+0041;', 'U+110000', 'U+0041-110000', 42, null, 'U+0041, '.repeat(300)]) {
      assert.throws(() => unicodeRanges(bad), /^Error: font: /, JSON.stringify(bad));
    }
    const ranges = unicodeRanges('U+0041-005A, U+0100');
    assert.deepEqual([0x40, 0x41, 0x5a, 0x5b, 0x100].map(c => inRanges(ranges, c)), [false, true, true, false, true]);
    assert.equal(codepointsSha256([0x41, 0x219]), codepointsSha256([0x41, 0x219]));
    assert.notEqual(codepointsSha256([0x41, 0x219]), codepointsSha256([0x41, 0x21]));
  });
});

describe('fallback overrides', () => {
  it('scales the fallback to the web font width and expresses vertical metrics at that scale', () => {
    const web = { unitsPerEm: 2000, ascender: 1800, descender: -400, lineGap: 100, averageAdvance: 1100 };
    const local = { unitsPerEm: 1000, ascender: 900, descender: -200, lineGap: 0, averageAdvance: 500 };
    assert.deepEqual(fallbackOverrides(web, local), { sizeAdjust: '110.00%', ascentOverride: '81.82%', descentOverride: '18.18%', lineGapOverride: '4.55%' });
    assert.throws(() => fallbackOverrides({ ...web, averageAdvance: undefined }, local), /averageAdvance/);
    assert.throws(() => fallbackOverrides(web, null), /unitsPerEm/);
    assert.throws(() => fallbackOverrides(web, { ...local, unitsPerEm: 0 }), /unitsPerEm/);
    // Only finite numbers of type number, in a sane range.
    for (const bad of [1e400, -1e400, Number.NaN, 'NaN', '5', true, [5], null, {}, -5, 1e9]) {
      for (const key of ['unitsPerEm', 'averageAdvance', 'ascender', 'lineGap']) {
        assert.throws(() => fallbackOverrides({ ...web, [key]: bad }, local), /^Error: font: metrics need/, `${key}: ${String(bad)}`);
        assert.throws(() => fallbackOverrides(web, { ...local, [key]: bad }), /^Error: font: metrics need/, `fallback ${key}: ${String(bad)}`);
      }
    }
    for (const bad of [5, 1e400, 'x', -1e9]) assert.throws(() => fallbackOverrides({ ...web, descender: bad }, local), /metrics need finite numbers/, String(bad));
    assert.throws(() => fallbackOverrides({ ...web, unitsPerEm: 2000.5 }, local), /integer/);
  });
});

describe('font-metrics command', () => {
  const io = () => {
    const out = { logs: [], errors: [], writes: [] };
    return [out, { log: m => out.logs.push(m), error: m => out.errors.push(m), write: (path, text) => out.writes.push([path, text]) }];
  };

  it('parses its arguments strictly', () => {
    assert.deepEqual(parseArgs(['a.woff2']), { files: ['a.woff2'] });
    assert.deepEqual(parseArgs(['--record', 'Arial=/x/Arial.ttf']), { record: [['Arial', '/x/Arial.ttf']] });
    for (const bad of [[], ['--record'], ['--record', 'Arial'], ['--record', '=x'], ['--record', 'Arial='], ['--record', '../x=a'], ['--record', `${'a'.repeat(60)}=x`]]) {
      assert.throws(() => parseArgs(bad), TypeError, JSON.stringify(bad));
    }
  });

  it('prints metrics for font files', () => {
    const [out, handlers] = io();
    assert.equal(main(['inter.woff2'], { ...handlers, read: () => inter }), 0);
    assert.equal(JSON.parse(out.logs[0])['inter.woff2'].unitsPerEm, 2048);
  });

  it('records fallback metrics as numbers only, keeping the web section', () => {
    const [out, handlers] = io();
    const previous = JSON.stringify({ fonts: { Old: { unitsPerEm: 1 } }, web: { Inter: { averageAdvance: 1 } } });
    const read = (path, encoding) => (encoding ? previous : inter);
    assert.equal(main(['--record', 'Sample=/somewhere/sample.woff2'], { ...handlers, root: '/pkg', read }), 0);
    const [path, text] = out.writes[0];
    assert.equal(path, join('/pkg', 'fonts', 'fallbacks.json'));
    const data = JSON.parse(text);
    assert.deepEqual(Object.keys(data.fonts), ['Old', 'Sample']);
    assert.deepEqual(Object.keys(data.fonts.Sample), ['family', 'version', 'unitsPerEm', 'ascender', 'descender', 'lineGap', 'averageAdvance']);
    assert.deepEqual(data.web, { Inter: { averageAdvance: 1 } });
    assert.doesNotMatch(text, /somewhere/, 'no local paths are stored');
    // Only a missing previous file starts fresh.
    const [fresh, freshHandlers] = io();
    const missing = (p, encoding) => { if (encoding) throw Object.assign(new Error('no such file'), { code: 'ENOENT' }); return inter; };
    assert.equal(main(['--record', 'Sample=a'], { ...freshHandlers, read: missing }), 0);
    assert.deepEqual(JSON.parse(fresh.writes[0][1]).web, {});
  });

  it('writes nothing when the previous fallbacks.json is unreadable, invalid JSON or not an object', () => {
    const cases = [
      ['permission denied', () => { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }); }, /cannot read .*permission denied/],
      ['invalid JSON', () => '{"fonts": {', /is not valid JSON .*nothing was written/],
      ['empty file', () => '', /is not valid JSON/],
      ['array', () => '[]', /is not a JSON object; nothing was written/],
      ['null', () => 'null', /is not a JSON object/],
    ];
    for (const [label, previous, message] of cases) {
      const [out, handlers] = io();
      const read = (p, encoding) => (encoding ? previous() : inter);
      assert.equal(main(['--record', 'Sample=a'], { ...handlers, read }), 2, label);
      assert.deepEqual(out.writes, [], `${label}: nothing written`);
      assert.match(out.errors[0], message, label);
    }
  });

  it('exits 2 with a message on bad input', () => {
    const [out, handlers] = io();
    assert.equal(main([], handlers), 2);
    assert.match(out.errors[0], /Usage/);
    assert.equal(main(['x'], { ...handlers, read: () => Buffer.from('nope') }), 2);
    assert.match(out.errors[1], /not a TrueType or OpenType file/);
  });
});
