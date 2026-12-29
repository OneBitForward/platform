import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { PACKAGE_DIR } from '../scripts/build.mjs';
import { applyThemePreference, getThemePreference, resolveTheme, setThemePreference, THEME_INIT_SCRIPT, THEME_PREFERENCES, THEME_STORAGE_KEY } from '../theme.mjs';

function fakeStorage(initial = {}, { failing = false } = {}) {
  const data = new Map(Object.entries(initial));
  const guard = () => { if (failing) throw new Error('SecurityError'); };
  return {
    data,
    getItem: key => { guard(); return data.has(key) ? data.get(key) : null; },
    setItem: (key, value) => { guard(); data.set(key, String(value)); },
    removeItem: key => { guard(); data.delete(key); },
  };
}

function fakeRoot() {
  const attributes = new Map();
  return {
    attributes,
    setAttribute: (k, v) => attributes.set(k, v),
    removeAttribute: k => attributes.delete(k),
    getAttribute: k => attributes.get(k) ?? null,
  };
}

describe('theme preference', () => {
  it('reads only valid saved values', () => {
    assert.deepEqual(THEME_PREFERENCES, ['light', 'dark', 'system']);
    assert.equal(getThemePreference(fakeStorage({ [THEME_STORAGE_KEY]: 'dark' })), 'dark');
    assert.equal(getThemePreference(fakeStorage({ [THEME_STORAGE_KEY]: 'sepia' })), 'system');
    assert.equal(getThemePreference(fakeStorage()), 'system');
    assert.equal(getThemePreference(fakeStorage({}, { failing: true })), 'system');
    assert.equal(getThemePreference(null), 'system');
    assert.equal(getThemePreference(), 'system'); // no localStorage in Node
  });

  it('applies light and dark as data-theme and system as no attribute', () => {
    const root = fakeRoot();
    applyThemePreference('dark', root);
    assert.equal(root.getAttribute('data-theme'), 'dark');
    applyThemePreference('system', root);
    assert.equal(root.getAttribute('data-theme'), null);
    assert.throws(() => applyThemePreference('sepia', root), TypeError);
    assert.doesNotThrow(() => applyThemePreference('light')); // no document in Node
  });

  it('saves and applies, and still switches when storage fails', () => {
    const storage = fakeStorage();
    const root = fakeRoot();
    assert.equal(setThemePreference('light', { storage, root }), 'light');
    assert.equal(storage.data.get(THEME_STORAGE_KEY), 'light');
    assert.equal(root.getAttribute('data-theme'), 'light');
    setThemePreference('system', { storage, root });
    assert.equal(storage.data.has(THEME_STORAGE_KEY), false);
    assert.equal(root.getAttribute('data-theme'), null);
    const blocked = fakeRoot();
    setThemePreference('dark', { storage: fakeStorage({}, { failing: true }), root: blocked });
    assert.equal(blocked.getAttribute('data-theme'), 'dark');
    assert.throws(() => setThemePreference('<script>', { storage, root }), TypeError);
    assert.equal(storage.data.has(THEME_STORAGE_KEY), false);
  });

  it('resolves system with prefers-color-scheme', () => {
    assert.equal(resolveTheme('dark'), 'dark');
    assert.equal(resolveTheme('light', () => ({ matches: true })), 'light');
    assert.equal(resolveTheme('system', () => ({ matches: true })), 'dark');
    assert.equal(resolveTheme('system', () => ({ matches: false })), 'light');
    assert.equal(resolveTheme('system', undefined), 'light');
  });

  it('ships the same pre-paint snippet as dist/theme-init.js, and the snippet is safe', () => {
    assert.equal(readFileSync(join(PACKAGE_DIR, 'dist/theme-init.js'), 'utf8'), `${THEME_INIT_SCRIPT}\n`);
    const run = (storage) => {
      const root = fakeRoot();
      vm.runInNewContext(THEME_INIT_SCRIPT, { localStorage: storage, document: { documentElement: root } });
      return root.getAttribute('data-theme');
    };
    assert.equal(run(fakeStorage({ [THEME_STORAGE_KEY]: 'dark' })), 'dark');
    assert.equal(run(fakeStorage({ [THEME_STORAGE_KEY]: 'light' })), 'light');
    assert.equal(run(fakeStorage({ [THEME_STORAGE_KEY]: '" onload="x' })), null);
    assert.equal(run(fakeStorage({}, { failing: true })), null);
  });
});
