import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import { inSrgbGamut } from '../lib/color.mjs';
import { cssValue, formatValue, knownCustomProperties, loadTokens, readTokenFiles, resolveToken, TokenError } from '../lib/tokens.mjs';

const files = readTokenFiles(join(PACKAGE_DIR, 'tokens'));
const model = loadTokens(files);
const colour = (l, c, h, alpha) => ({ colorSpace: 'oklch', components: [l, c, h], ...(alpha === undefined ? {} : { alpha }) });

// A minimal valid token set to mutate in failure tests.
function base() {
  const mode = { color: { $type: 'color', text: { $value: colour(0.2, 0, 0) } } };
  const accentMode = fill => ({ $type: 'color', fill: { $value: colour(fill, 0.1, 30) }, 'fill-hover': { $value: colour(fill, 0.1, 30) }, 'on-fill': { $value: colour(1, 0, 0) }, text: { $value: colour(fill, 0.1, 30) }, focus: { $value: colour(fill, 0.1, 30) } });
  return {
    space: { $type: 'dimension', 1: { $value: { value: 4, unit: 'px' } } },
    theme: { light: structuredClone(mode), dark: structuredClone(mode) },
    accent: { $extensions: { 'com.onebitforward': { default: 'a' } }, a: { light: accentMode(0.5), dark: accentMode(0.8) } },
    character: { $extensions: { 'com.onebitforward': { default: 'x' } }, x: { gap: { $type: 'dimension', $value: '{space.1}' } } },
  };
}
const load = (data, extra = []) => loadTokens([{ name: 'test.tokens.json', data }, ...extra]);
const rejects = (mutate, pattern) => {
  const data = base();
  mutate(data);
  assert.throws(() => load(data), error => error instanceof TokenError && pattern.test(error.message));
};

describe('design tokens', () => {
  it('load as the W3C DTCG format with every expected scope', () => {
    assert.deepEqual(model.accents, ['ember', 'blue', 'violet', 'teal', 'green', 'pink', 'amber', 'graphite']);
    assert.deepEqual(model.characters, ['crisp', 'soft', 'editorial']);
    assert.deepEqual(model.defaults, { accent: 'ember', character: 'crisp' });
    for (const { data } of files) assert.ok(typeof data.$description === 'string');
    for (const token of model.list) {
      assert.ok(token.type, token.id);
      if (token.type === 'color' && typeof token.value === 'object') assert.equal(token.value.colorSpace, 'oklch', token.id);
    }
  });

  it('keep every colour inside the sRGB gamut so measured contrast matches the screen', () => {
    for (const token of model.list.filter(t => t.type === 'color' && typeof t.value === 'object')) {
      assert.ok(inSrgbGamut(token.value.components), `${token.id} is outside sRGB`);
    }
  });

  it('put every spacing, control height and padding on the 4px grid', () => {
    const grid = model.list.filter(t => t.type === 'dimension' && typeof t.value === 'object' && t.value.unit === 'px'
      && (t.path[0] === 'space' || ['control', 'button', 'space'].includes(t.scope.rest?.[0])));
    assert.ok(grid.length > 15);
    for (const token of grid) assert.equal(token.value.value % 4, 0, `${token.id} is ${token.value.value}px`);
  });

  it('give every character a different shape and keep colour out of characters', () => {
    const radius = c => resolveToken(model, `character.${c}.radius.button`).value;
    assert.deepEqual(model.characters.map(radius), [6, 12, 3]);
    assert.equal(resolveToken(model, 'character.soft.radius.segmented').value, 13);
    assert.equal(resolveToken(model, 'character.soft.radius.segment').value, 10);
    assert.equal(resolveToken(model, 'character.soft.radius.badge').value, 999);
    for (const token of model.list.filter(t => t.scope.kind === 'character' && t.type === 'color')) {
      assert.match(token.value, /^\{(theme\.light\.|color\.transparent)/, `${token.id} must alias a theme colour`);
    }
  });

  it('resolve aliases into theme colours per mode', () => {
    const light = resolveToken(model, 'character.crisp.card-border', 'light');
    const dark = resolveToken(model, 'character.crisp.card-border', 'dark');
    assert.notDeepEqual(light, dark);
    assert.equal(cssValue(model, model.byPath.get('character.crisp.card-border')), 'var(--ob-color-border)');
    assert.equal(cssValue(model, model.byPath.get('accent.blue.light.text')), 'var(--ob-color-accent)');
    assert.throws(() => resolveToken(model, 'nope.token'), TokenError);
  });

  it('lists derived and generated custom properties', () => {
    const names = knownCustomProperties(model);
    for (const name of ['--ob-color-accent', '--ob-color-accent-soft', '--ob-radius-button', '--ob-control-height', '--ob-space-4']) assert.ok(names.has(name), name);
  });

  it('format each token type as CSS', () => {
    assert.equal(formatValue('color', colour(0.5, 0.1, 30)), 'oklch(0.5 0.1 30)');
    assert.equal(formatValue('color', colour(0.5, 0, 'none', 0.5)), 'oklch(0.5 0 none / 0.5)');
    assert.equal(formatValue('color', colour(0, 0, 0, 0)), 'transparent');
    assert.equal(formatValue('dimension', { value: 0.8125, unit: 'rem' }), '0.8125rem');
    assert.equal(formatValue('duration', { value: 150, unit: 'ms' }), '150ms');
    assert.equal(formatValue('fontFamily', ['Inter', 'system-ui', 'Segoe "UI"']), '"Inter", system-ui, "Segoe UI"');
    assert.equal(formatValue('fontFamily', 'Georgia'), '"Georgia"');
    assert.equal(formatValue('fontFeatureSettings', ['cv11', 'ss01']), '"cv11", "ss01"');
    assert.equal(formatValue('fontFeatureSettings', []), 'normal');
    assert.equal(formatValue('cubicBezier', [0.2, 0.7, 0.2, 1]), 'cubic-bezier(0.2, 0.7, 0.2, 1)');
    assert.equal(formatValue('number', -0.02, { unit: 'em' }), '-0.02em');
    assert.equal(formatValue('fontWeight', 560), '560');
    const px = v => ({ value: v, unit: 'px' });
    assert.equal(formatValue('shadow', { color: colour(0, 0, 0, 0.4), offsetX: px(0), offsetY: px(1), blur: px(2), spread: px(0), inset: true }), 'inset 0 1px 2px 0 oklch(0 0 0 / 0.4)');
    assert.equal(formatValue('shadow', [{ color: colour(0, 0, 0, 0), offsetX: px(0), offsetY: px(0), blur: px(0), spread: px(0) }]), 'none');
  });

  it('accept the minimal fixture', () => {
    const fixture = load(base());
    assert.deepEqual(fixture.accents, ['a']);
  });

  it('reject invalid token files with a clear message', () => {
    rejects(d => { d.space[1].$value = { value: 4, unit: 'em' }; }, /dimension needs/);
    rejects(d => { d.space[1].$value = '{space.missing}'; }, /does not exist/);
    rejects(d => { d.space.$type = 'gradient'; }, /unsupported or missing \$type/);
    rejects(d => { d.space.Big = { $value: { value: 4, unit: 'px' } }; }, /lowercase/);
    rejects(d => { d.space.x = 5; }, /expected a token or a group/);
    rejects(d => { d.theme.light.color.text.$value = { colorSpace: 'srgb', components: [1, 1, 1] }; }, /OKLCH objects/);
    rejects(d => { d.theme.light.color.text.$value = colour(1.5, 0, 0); }, /lightness/);
    rejects(d => { d.theme.light.color.text.$value = colour(0.5, 0, 0, 2); }, /alpha/);
    rejects(d => { d.theme.light.color.text.$value = { colorSpace: 'oklch', components: [0.5, 0] }; }, /three components/);
    rejects(d => { d.theme.light.color.text.$value = colour(0.5, 'x', 0); }, /expected a number/);
    rejects(d => { d.theme.dark.color.extra = { $value: colour(0.5, 0, 0) }; }, /same tokens/);
    rejects(d => { d.theme.sepia = d.theme.light; }, /light" or "dark/);
    rejects(d => { d.accent.a.sepia = {}; d.accent.a.sepia.fill = { $type: 'color', $value: colour(0.5, 0, 0) }; }, /accent.<name>.light/);
    rejects(d => { d.accent.a.light.glow = { $value: colour(0.5, 0, 0) }; }, /must be one of/);
    rejects(d => { d.accent.$extensions['com.onebitforward'].default = 'zz'; }, /default "zz"/);
    rejects(d => { d.character.x.gap.$value = '{theme.light.color.text}'; }, /alias type/);
    rejects(d => { d.accent.a.light.focus.$value = '{accent.a.dark.fill}'; }, /another scope/);
    rejects(d => { d.space[2] = { $value: '{space.3}' }; d.space[3] = { $value: '{space.2}' }; }, /cycle/);
    rejects(d => { d.font = { $type: 'fontFamily', ui: { $value: [] } }; }, /fontFamily/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: 'ss01' } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: ['SS01'] } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: ['ss1'] } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: ['ss01', 'ss01'] } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: ['ss01"; color: red'] } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: [1] } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.font = { $type: 'fontFeatureSettings', x: { $value: Array(21).fill(0).map((_, i) => `ss${String(i).padStart(2, '0')}`) } }; }, /fontFeatureSettings must be a list of distinct four-character feature tags/);
    rejects(d => { d.weight = { $type: 'fontWeight', x: { $value: 2000 } }; }, /1 to 1000/);
    rejects(d => { d.ease = { $type: 'cubicBezier', x: { $value: [1, 2] } }; }, /four numbers/);
    rejects(d => { d.n = { $type: 'number', x: { $value: '1' } }; }, /expected a number/);
    rejects(d => { d.s = { $type: 'shadow', x: { $value: [1] } }; }, /shadow layers/);
    rejects(d => { d.s = { $type: 'duration', x: { $value: { value: 1, unit: 'h' } } }; }, /duration needs/);
    rejects(d => { d['space-1'] = { $type: 'dimension', $value: { value: 4, unit: 'px' } }; d.space.$type = 'dimension'; d.space['1'].$value = { value: 4, unit: 'px' }; }, /same CSS name/);
  });

  it('reject the same token defined in two files', () => {
    const data = base();
    assert.throws(() => load(data, [{ name: 'other.tokens.json', data: { space: { 1: { $value: { value: 8, unit: 'px' } } } } }]), /more than one file/);
  });
});
