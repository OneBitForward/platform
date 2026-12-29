import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import { composite, contrast, formatRatio, inSrgbGamut, luminance, oklchToSrgb } from '../lib/color.mjs';
import { accentSummary, contrastReport, NON_TEXT, TEXT } from '../lib/contrast.mjs';
import { loadTokens, readTokenFiles } from '../lib/tokens.mjs';

const model = loadTokens(readTokenFiles(join(PACKAGE_DIR, 'tokens')));
const rows = contrastReport(model);
const failures = rows.filter(r => r.ratio < r.minimum)
  .map(r => `${r.mode} ${r.accent ?? ''} ${r.foreground} on ${r.background}: ${r.ratio.toFixed(2)} < ${r.minimum}`);

describe('colour maths', () => {
  it('matches WCAG reference values', () => {
    const white = oklchToSrgb([1, 0, 0]);
    const black = oklchToSrgb([0, 0, 0]);
    assert.ok(Math.abs(luminance(white) - 1) < 1e-3);
    assert.ok(Math.abs(contrast(white, black) - 21) < 0.01);
    assert.equal(contrast(white, black), contrast(black, white));
    assert.deepEqual(composite([1, 1, 1], 0.5, [0, 0, 0]), [0.5, 0.5, 0.5]);
    assert.equal(inSrgbGamut([0.7, 0.4, 30]), false);
    assert.equal(formatRatio(4.499), '4.49');
    assert.deepEqual(oklchToSrgb([0.5, 0, Number.NaN]), oklchToSrgb([0.5, 0, 0]));
  });
});

describe('contrast promised by the tokens', () => {
  it('covers every accent in both modes for text on fill, links and the focus ring', () => {
    for (const accent of model.accents) {
      for (const mode of ['light', 'dark']) {
        const mine = rows.filter(r => r.accent === accent && r.mode === mode);
        assert.ok(mine.some(r => r.foreground === 'on-fill' && r.minimum === TEXT), `${accent} ${mode} on-fill`);
        assert.ok(mine.some(r => r.foreground === 'text' && r.background === 'background'), `${accent} ${mode} link`);
        assert.ok(mine.some(r => r.foreground === 'focus' && r.minimum === NON_TEXT), `${accent} ${mode} focus`);
      }
    }
    assert.equal(accentSummary(rows).length, model.accents.length * 2);
  });

  it('covers body, secondary and tertiary text on every surface and input borders', () => {
    for (const mode of ['light', 'dark']) {
      for (const text of ['text', 'text-secondary', 'text-tertiary']) {
        assert.equal(rows.filter(r => r.group === 'text' && r.mode === mode && r.foreground === text).length, 6);
      }
      assert.equal(rows.filter(r => r.mode === mode && r.foreground === 'border-input' && r.minimum === NON_TEXT).length, 4);
    }
  });

  it('covers the 0.2 components: pressed stats and current nav on accent-soft, status icons on their surfaces', () => {
    for (const accent of model.accents) {
      for (const mode of ['light', 'dark']) {
        const mine = rows.filter(r => r.group === 'component' && r.accent === accent && r.mode === mode);
        for (const fg of ['text', 'text-secondary']) assert.ok(mine.some(r => r.foreground === fg && r.minimum === TEXT), `${accent} ${mode} ${fg}`);
        for (const fg of ['success', 'warning', 'danger', 'info', 'text-tertiary']) assert.ok(mine.some(r => r.foreground === fg && r.minimum === NON_TEXT), `${accent} ${mode} ${fg}`);
      }
    }
    for (const mode of ['light', 'dark']) {
      assert.ok(rows.some(r => r.mode === mode && r.foreground === 'success' && r.background === 'code-background'), `${mode} copied check`);
    }
  });

  it('meets WCAG AA for every pair', () => {
    assert.deepEqual(failures, []);
  });

  it('uses dark text on the amber fill', () => {
    const amber = rows.find(r => r.accent === 'amber' && r.mode === 'light' && r.foreground === 'on-fill');
    assert.ok(amber.ratio >= TEXT);
  });
});
