// @onebitforward/design-system: copy-to-clipboard behaviour for ob-copy buttons
// (standalone, and inside ob-command blocks). An external classic script, so it
// works under a strict Content-Security-Policy (no inline code, no eval, no
// network). Load it once, anywhere in the page:
//   <script src="/design-system/copy.js" defer></script>
//
// One delegated click listener on the document, so buttons added later work too.
// The text to copy comes from the element named by data-ob-copy-target or from
// data-ob-copy-text. A target must carry data-ob-copy-source, be rendered, hold
// text only and not be a script, style, template, textarea or input; otherwise
// the copy is refused ("Copy is not available here") and nothing is selected.
// Text with bidi controls, zero-width or other invisible characters, C0 or C1
// controls (tab and an interior line feed are allowed) or a blank last line is
// refused the same way, and so is a line feed in a command block that is not
// marked data-ob-copy-multiline, so the clipboard only ever gets what the user sees.
// The clipboard write happens inside the click handler (user activation). The
// button's content never changes: the icons swap by CSS through data-state, the
// tooltip and the status region get fixed messages through textContent. The only
// global is window.obCopy.init(root), which attaches the listener to another
// root (a shadow root, say) and is safe to call twice.
(function () {
  'use strict';
  // A real obCopy has a function init; an element named obCopy (DOM clobbering) does not.
  if (window.obCopy && typeof window.obCopy.init === 'function') return;

  var COPIED = 'Copied to clipboard';
  var MANUAL = 'Select and copy manually';
  var REFUSED = 'Copy is not available here';
  var UNAVAILABLE = 'Copying is not available in this browser';
  var SHOW_MS = 2000;
  var FAILED_MS = 4000;
  // The same characters command() in html.mjs refuses: controls other than tab
  // and line feed, format and default-ignorable characters, line and paragraph
  // separators and U+2800.
  var UNSAFE = /[^\P{Cc}\t\n]|[\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
  var NOT_A_SOURCE = /^(?:script|style|template|textarea|input)$/i;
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

  // A usable source: marked, rendered and visible, text only, and not a raw-text or form element.
  function isSource(target) {
    return !!target &&
      target.hasAttribute('data-ob-copy-source') &&
      !NOT_A_SOURCE.test(target.localName || '') &&
      !(target.children && target.children.length > 0) &&
      typeof target.getClientRects === 'function' && target.getClientRects().length > 0 &&
      // Where the browser can tell, also refuse text made invisible with visibility or opacity.
      (typeof target.checkVisibility !== 'function' || target.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  }

  // A blank last line after a line feed: a pasted trailing newline runs a command.
  function endsWithBlankLine(text) {
    return text.slice(text.trimEnd().length).indexOf('\n') !== -1;
  }

  // A command block copies one line unless its renderer marked it multi-line.
  function multilineCommand(target, text) {
    return !!target && text.indexOf('\n') !== -1 && typeof target.closest === 'function' &&
      !!target.closest('.ob-command') && !target.hasAttribute('data-ob-copy-multiline');
  }

  function copy(button) {
    var id = button.getAttribute('data-ob-copy-target');
    var target = null;
    var text;
    if (id !== null) {
      target = targetOf(button, id);
      // Hidden child elements could put text on the clipboard that the user
      // cannot see (pastejacking): refuse, and select nothing.
      if (!isSource(target)) { show(button, 'failed', REFUSED); return; }
      text = target.textContent;
    } else {
      text = button.getAttribute('data-ob-copy-text');
      if (text === null) return;
    }
    if (typeof text !== 'string' || UNSAFE.test(text) || endsWithBlankLine(text) || multilineCommand(target, text)) { show(button, 'failed', REFUSED); return; }
    // With a target the user can still copy by hand; literal text has nothing to select.
    var failed = function () {
      if (target) { selectText(target); show(button, 'failed', MANUAL); } else show(button, 'failed', UNAVAILABLE);
    };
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
