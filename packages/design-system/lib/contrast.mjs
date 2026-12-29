// Contrast checks computed from the tokens. The build prints them in the agent
// guide and the gallery; the tests fail when any pair drops below its minimum.

import { composite, contrast, oklchToSrgb } from './color.mjs';
import { MODES, resolveToken } from './tokens.mjs';

export const TEXT = 4.5; // WCAG 1.4.3, normal text
export const NON_TEXT = 3; // WCAG 1.4.11, focus rings and input borders

const SURFACES = ['background', 'surface', 'surface-muted', 'surface-strong', 'surface-raised', 'code-background'];
const LINK_SURFACES = ['background', 'surface', 'surface-muted'];
const BORDER_SURFACES = ['background', 'surface', 'surface-muted', 'surface-strong'];
const STATUSES = ['success', 'warning', 'danger', 'info'];

/** sRGB for a colour token in a mode, composited over a backdrop when translucent. */
function rgb(model, id, mode, backdrop) {
  const value = resolveToken(model, id, mode);
  const colour = oklchToSrgb(value.components);
  const alpha = value.alpha ?? 1;
  return alpha < 1 ? composite(colour, alpha, backdrop) : colour;
}

/**
 * Every pair the system promises, with its measured ratio.
 * Returns [{ group, mode, accent, foreground, background, minimum, ratio }].
 */
export function contrastReport(model) {
  const rows = [];
  for (const mode of MODES) {
    const theme = name => `theme.${mode}.color.${name}`;
    const surface = name => rgb(model, theme(name), mode);
    const add = (group, foreground, fg, background, bg, minimum, accent = null) => {
      rows.push({ group, mode, accent, foreground, background, minimum, ratio: contrast(fg, bg) });
    };

    for (const text of ['text', 'text-secondary', 'text-tertiary']) {
      for (const name of SURFACES) add('text', text, surface(text), name, surface(name), TEXT);
    }
    for (const name of BORDER_SURFACES) add('input border', 'border-input', surface('border-input'), name, surface(name), NON_TEXT);
    for (const status of STATUSES) {
      for (const name of [`${status}-surface`, 'surface', 'background']) add('status', status, surface(status), name, surface(name), TEXT);
    }
    add('status', 'on-danger', surface('on-danger'), 'danger-fill', surface('danger-fill'), TEXT);
    add('status', 'on-danger', surface('on-danger'), 'danger-fill-hover', surface('danger-fill-hover'), TEXT);
    add('inverse', 'inverse-text', surface('inverse-text'), 'inverse-surface', surface('inverse-surface'), TEXT);
    add('inverse', 'inverse-success', surface('inverse-success'), 'inverse-surface', surface('inverse-surface'), NON_TEXT);

    const softShare = resolveToken(model, `theme.${mode}.mix.accent-soft`, mode) / 100;
    for (const accent of model.accents) {
      const token = key => rgb(model, `accent.${accent}.${mode}.${key}`, mode);
      add('accent', 'on-fill', token('on-fill'), 'fill', token('fill'), TEXT, accent);
      add('accent', 'on-fill', token('on-fill'), 'fill-hover', token('fill-hover'), TEXT, accent);
      for (const name of LINK_SURFACES) add('accent', 'text', token('text'), name, surface(name), TEXT, accent);
      const soft = composite(token('fill'), softShare, surface('surface'));
      add('accent', 'text', token('text'), 'accent-soft on surface', soft, TEXT, accent);
      for (const name of LINK_SURFACES) add('accent', 'focus', token('focus'), name, surface(name), NON_TEXT, accent);
      // On the accent-soft fill: a pressed stat tile (label, number, status icon) and the
      // current navigation item (status icon, including the grey "unknown" one).
      for (const text of ['text', 'text-secondary']) add('component', text, surface(text), 'accent-soft on surface', soft, TEXT, accent);
      for (const status of [...STATUSES, 'text-tertiary']) add('component', status, surface(status), 'accent-soft on surface', soft, NON_TEXT, accent);
    }
    // Status icons on the other surfaces the new components use: the copied check on the
    // code background, navigation status on the hovered item, stat and check icons on surfaces.
    for (const status of STATUSES) {
      for (const name of ['code-background', 'surface-muted', 'surface-raised']) add('component', status, surface(status), name, surface(name), NON_TEXT);
    }
    add('component', 'text-tertiary', surface('text-tertiary'), 'surface-muted', surface('surface-muted'), NON_TEXT);
  }
  return rows;
}

/** The weakest pair per accent and mode, for compact tables. */
export function accentSummary(rows) {
  const out = new Map();
  for (const row of rows.filter(r => r.group === 'accent')) {
    const key = `${row.accent}|${row.mode}`;
    const entry = out.get(key) ?? { accent: row.accent, mode: row.mode, onFill: Infinity, text: Infinity, focus: Infinity };
    const field = row.foreground === 'on-fill' ? 'onFill' : row.foreground;
    entry[field] = Math.min(entry[field], row.ratio);
    out.set(key, entry);
  }
  return [...out.values()];
}
