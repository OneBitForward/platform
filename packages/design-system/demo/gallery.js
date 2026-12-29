// Gallery review tool. Not part of the design system: products never let users
// change the character or accent. Loaded as an external classic script so the
// gallery works under a CSP without 'unsafe-inline', and from file:// too.
//
// URL parameters (for screenshots and tests): ?character=&accent=&mode=&products=assigned
(function () {
  'use strict';
  var root = document.documentElement;
  var allowed = {
    character: ['crisp', 'soft', 'editorial'],
    accent: ['ember', 'blue', 'violet', 'teal', 'green', 'pink', 'amber', 'graphite'],
    mode: ['light', 'dark', 'system']
  };
  var STORE = 'ob-gallery';
  var THEME = 'ob-theme'; // the same key theme.mjs uses

  function read(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function write(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value);
    } catch (e) { /* storage blocked: keep the choice for this page */ }
  }
  function pick(list, value, fallback) { return list.indexOf(value) === -1 ? fallback : value; }

  var params = new URLSearchParams(window.location.search);
  var saved = {};
  try { saved = JSON.parse(read(STORE) || '{}') || {}; } catch (e) { saved = {}; }
  var state = {
    character: pick(allowed.character, params.get('character') || saved.character, 'crisp'),
    accent: pick(allowed.accent, params.get('accent') || saved.accent, 'ember'),
    mode: pick(allowed.mode, params.get('mode') || read(THEME), 'system'),
    assigned: (params.get('products') || saved.products) === 'assigned'
  };

  function apply() {
    root.setAttribute('data-character', state.character);
    root.setAttribute('data-accent', state.accent);
    if (state.mode === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', state.mode);
    var frames = document.querySelectorAll('[data-sample-character]');
    for (var i = 0; i < frames.length; i++) {
      if (state.assigned) {
        frames[i].setAttribute('data-character', frames[i].getAttribute('data-sample-character'));
        frames[i].setAttribute('data-accent', frames[i].getAttribute('data-sample-accent'));
      } else {
        frames[i].removeAttribute('data-character');
        frames[i].removeAttribute('data-accent');
      }
    }
  }

  function persist() {
    write(STORE, JSON.stringify({ character: state.character, accent: state.accent, products: state.assigned ? 'assigned' : 'switcher' }));
    write(THEME, state.mode === 'system' ? null : state.mode);
    var url = new URL(window.location.href);
    url.searchParams.set('character', state.character);
    url.searchParams.set('accent', state.accent);
    url.searchParams.set('mode', state.mode);
    if (state.assigned) url.searchParams.set('products', 'assigned'); else url.searchParams.delete('products');
    try { window.history.replaceState(null, '', url); } catch (e) { /* file:// in some browsers */ }
  }

  apply(); // before first paint: this script runs in <head>

  function syncControls() {
    ['character', 'accent', 'mode'].forEach(function (name) {
      var input = document.querySelector('input[name="demo-' + name + '"][value="' + state[name] + '"]');
      if (input) input.checked = true;
    });
    var assigned = document.querySelector('[data-demo-control="assigned"]');
    if (assigned) assigned.checked = state.assigned;
    // The theme switch examples (dist/theme-switch.js) show the same mode as the toolbar.
    var switches = document.querySelectorAll('.ob-theme-switch input[type="radio"]');
    for (var i = 0; i < switches.length; i++) switches[i].checked = switches[i].value === state.mode;
  }

  function copy(button) {
    var source = document.getElementById(button.getAttribute('data-copy'));
    if (!source || !navigator.clipboard) return;
    navigator.clipboard.writeText(source.textContent).then(function () {
      var label = button.lastChild;
      var before = label.textContent;
      label.textContent = 'Copied';
      setTimeout(function () { label.textContent = before; }, 1500);
    }, function () { /* clipboard refused: nothing to do */ });
  }

  // ARIA tabs: the selected tab shows its panel (aria-controls) and hides the others.
  function selectTab(tab) {
    var list = tab.closest('[role="tablist"]');
    var tabs = list.querySelectorAll('[role="tab"]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i] === tab;
      tabs[i].setAttribute('aria-selected', String(on));
      tabs[i].tabIndex = on ? 0 : -1;
      var panel = document.getElementById(tabs[i].getAttribute('aria-controls') || '');
      if (panel) panel.hidden = !on;
    }
    tab.focus();
  }

  var TAB_KEYS = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' };

  document.addEventListener('DOMContentLoaded', function () {
    apply();
    syncControls();
    var indeterminate = document.querySelectorAll('[data-indeterminate]');
    for (var i = 0; i < indeterminate.length; i++) indeterminate[i].indeterminate = true;

    document.addEventListener('change', function (event) {
      var target = event.target;
      var match = /^demo-(character|accent|mode)$/.exec(target.name || '');
      if (match) state[match[1]] = pick(allowed[match[1]], target.value, state[match[1]]);
      else if (target.closest && target.closest('.ob-theme-switch')) state.mode = pick(allowed.mode, target.value, state.mode);
      else if (target.getAttribute('data-demo-control') === 'assigned') state.assigned = target.checked;
      else return;
      apply();
      persist();
      syncControls();
    });

    document.addEventListener('click', function (event) {
      var copyButton = event.target.closest('[data-copy]');
      if (copyButton) { copy(copyButton); return; }
      var opener = event.target.closest('[data-demo-open]');
      if (opener) {
        var dialog = document.getElementById(opener.getAttribute('data-demo-open'));
        if (dialog && dialog.showModal) dialog.showModal();
        return;
      }
      var tab = event.target.closest('[role="tab"]');
      if (tab && !tab.disabled) selectTab(tab);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        var tips = document.querySelectorAll('.ob-tooltip');
        for (var t = 0; t < tips.length; t++) tips[t].classList.add('ob-tooltip--dismissed');
      }
      var tab = event.target.closest && event.target.closest('[role="tab"]');
      var move = tab ? TAB_KEYS[event.key] : undefined;
      if (move !== undefined && Object.prototype.hasOwnProperty.call(TAB_KEYS, event.key)) {
        var tabs = Array.prototype.filter.call(tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]'), function (x) { return !x.disabled; });
        var index = move === 'first' ? 0 : move === 'last' ? tabs.length - 1 : tabs.indexOf(tab) + move;
        selectTab(tabs[(index + tabs.length) % tabs.length]);
        event.preventDefault();
      }
    });
    ['mouseover', 'focusin'].forEach(function (type) {
      document.addEventListener(type, function (event) {
        var tip = event.target.closest && event.target.closest('.ob-tooltip');
        if (!tip) {
          var tips = document.querySelectorAll('.ob-tooltip--dismissed');
          for (var t = 0; t < tips.length; t++) tips[t].classList.remove('ob-tooltip--dismissed');
        }
      });
    });
  });
})();
