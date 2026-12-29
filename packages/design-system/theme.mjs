// Colour mode preference for end users: light, dark or system.
// No dependencies. Works in the browser; every function takes its globals as
// optional arguments so it can be tested and used during server rendering.
//
// The preference is stored in localStorage under THEME_STORAGE_KEY and applied
// as data-theme on <html>. "system" removes the attribute so the
// prefers-color-scheme media query decides. Characters and accents are product
// decisions and are never stored or changed here.

export const THEME_STORAGE_KEY = 'ob-theme';
export const THEME_PREFERENCES = Object.freeze(['light', 'dark', 'system']);

const isPreference = value => THEME_PREFERENCES.includes(value);

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null; // reading it can throw when storage is blocked
  } catch {
    return null;
  }
}

const defaultRoot = () => globalThis.document?.documentElement ?? null;

/** The saved preference, or "system" when nothing valid is saved or storage is unavailable. */
export function getThemePreference(storage = defaultStorage()) {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return isPreference(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

/** Set data-theme on the root element for a preference. */
export function applyThemePreference(preference, root = defaultRoot()) {
  if (!isPreference(preference)) throw new TypeError(`Unknown theme preference: ${String(preference)}`);
  if (!root) return;
  if (preference === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', preference);
}

/** Save and apply a preference. Storage failures are ignored; the page still switches. */
export function setThemePreference(preference, { storage = defaultStorage(), root = defaultRoot() } = {}) {
  applyThemePreference(preference, root);
  try {
    if (preference === 'system') storage?.removeItem(THEME_STORAGE_KEY);
    else storage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Private browsing or blocked storage: keep the choice for this page only.
  }
  return preference;
}

/** The mode actually shown: resolves "system" with prefers-color-scheme. */
export function resolveTheme(preference, matchMedia = globalThis.matchMedia) {
  if (preference === 'light' || preference === 'dark') return preference;
  return matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Runs before first paint so a saved choice never flashes the wrong mode.
 * Put it in <head> before the stylesheet, either inline (allow it in a CSP with
 * the sha256 hash printed in dist/AGENT-GUIDE.md) or as dist/theme-init.js.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})();`;
