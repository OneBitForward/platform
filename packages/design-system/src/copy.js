// @onebitforward/design-system: copy-to-clipboard behaviour for ob-copy buttons
// (standalone, and inside ob-command blocks). An external classic script, so it
// works under a strict Content-Security-Policy (no inline code, no eval, no
// network). Load it once, anywhere in the page:
//   <script src="/design-system/copy.js" defer></script>
//
// One delegated click listener on the document, so buttons added later work too.
// The text to copy comes from the element named by data-ob-copy-target (its
// textContent; it must hold text only) or from data-ob-copy-text. That text only
// ever goes to the clipboard. The clipboard write happens inside the click
// handler (user activation). The button's content never changes: the icons swap
// by CSS through data-state, the tooltip and the status region get fixed
// messages through textContent. The only global is window.obCopy.init(root),
// which attaches the listener to another root (a shadow root, say) and is safe
// to call twice.
(function () {
  'use strict';
  if (window.obCopy) return;

  var COPIED = 'Copied to clipboard';
  var FAILED = 'Select and copy manually';
  var SHOW_MS = 2000;
  var FAILED_MS = 4000;
  var timers = new WeakMap();
  var roots = new WeakSet();

  function selectText(node) {
    var selection = window.getSelection && window.getSelection();
    if (!selection || !node) return;
    var range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // The status region announces the result once; it is emptied first so the
  // same message is announced again on the next copy.
  function announce(wrapper, message) {
    var status = wrapper && wrapper.querySelector('.ob-copy__status');
    if (!status) return;
    status.textContent = '';
    window.setTimeout(function () { status.textContent = message; }, 50);
  }

  function show(button, state, message) {
    var wrapper = button.closest('.ob-copy');
    var tip = wrapper && wrapper.querySelector('.ob-copy__tip');
    clearTimeout(timers.get(button));
    button.setAttribute('data-state', state);
    if (tip) tip.textContent = message;
    announce(wrapper, message);
    timers.set(button, window.setTimeout(function () {
      button.removeAttribute('data-state');
      if (tip) tip.textContent = '';
    }, state === 'copied' ? SHOW_MS : FAILED_MS));
  }

  // The element the button copies from, looked up in the button's own document or shadow root.
  function targetOf(button, id) {
    var root = typeof button.getRootNode === 'function' ? button.getRootNode() : document;
    var finder = root && typeof root.getElementById === 'function' ? root : document;
    return finder.getElementById(id);
  }

  function copy(button) {
    var id = button.getAttribute('data-ob-copy-target');
    var target = null;
    var text;
    if (id !== null) {
      target = targetOf(button, id);
      if (!target) return;
      text = target.textContent;
    } else {
      text = button.getAttribute('data-ob-copy-text');
      if (text === null) return;
    }
    var failed = function () {
      selectText(target);
      show(button, 'failed', FAILED);
    };
    // Text only: hidden child elements could put text on the clipboard that the
    // user cannot see (pastejacking), so a target with elements inside is never copied.
    if (target && target.children && target.children.length > 0) {
      failed();
      return;
    }
    var clipboard = navigator.clipboard;
    if (!window.isSecureContext || !clipboard || typeof clipboard.writeText !== 'function') {
      failed();
      return;
    }
    var pending;
    try {
      pending = clipboard.writeText(text);
    } catch (error) {
      failed();
      return;
    }
    Promise.resolve(pending).then(function () { show(button, 'copied', COPIED); }, failed);
  }

  function onClick(event) {
    var origin = event.target;
    if (!origin || typeof origin.closest !== 'function') return;
    var button = origin.closest('.ob-copy__button');
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    copy(button);
  }

  function init(root) {
    var scope = root || document;
    if (roots.has(scope) || typeof scope.addEventListener !== 'function') return;
    roots.add(scope);
    scope.addEventListener('click', onClick);
  }

  window.obCopy = Object.freeze({ init: init });
  init(document);
})();
