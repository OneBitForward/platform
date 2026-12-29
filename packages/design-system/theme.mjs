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

/**
 * Wires every ob-theme-switch on the page: ships as dist/theme-switch.js, an
 * external classic script (CSP-safe, no inline code). It marks the saved choice
 * as checked when the page loads, and a change on any switch (also one added
 * later: the listener is delegated) applies and saves the choice and keeps the
 * other switches in step. Only the three known values are ever applied. No globals.
 */
export const THEME_SWITCH_SCRIPT = `(function(){"use strict";var K="${THEME_STORAGE_KEY}",V=["light","dark","system"],d=document,r=d.documentElement;
function get(){try{var t=localStorage.getItem(K);return t==="light"||t==="dark"?t:"system"}catch(e){return"system"}}
function sync(v){var l=d.querySelectorAll(".ob-theme-switch input[type=radio]");for(var i=0;i<l.length;i++)l[i].checked=l[i].value===v}
function set(v){if(V.indexOf(v)===-1)return;if(v==="system")r.removeAttribute("data-theme");else r.setAttribute("data-theme",v);try{if(v==="system")localStorage.removeItem(K);else localStorage.setItem(K,v)}catch(e){}sync(v)}
d.addEventListener("change",function(e){var t=e.target;if(t instanceof HTMLInputElement&&t.type==="radio"&&t.closest(".ob-theme-switch"))set(t.value)});
addEventListener("storage",function(e){if(e.key===K||e.key===null){var v=get();if(v==="system")r.removeAttribute("data-theme");else r.setAttribute("data-theme",v);sync(v)}});
if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",function(){sync(get())});else sync(get())})();`;
