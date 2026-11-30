/* Small shared helpers: escaping, inline formatting, storage, clipboard, toast. */
(function (DP) {
  'use strict';

  var u = DP.util = {};

  u.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  /* Escape text, then turn `backticks` into <code>. */
  u.fmt = function (s) {
    return u.esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  };

  u.plain = function (s) {
    return String(s || '').replace(/`/g, '');
  };

  /* localStorage can throw (private mode, blocked storage): never let it break the page. */
  u.load = function (key, fallback) {
    try {
      var v = window.localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) {
      return fallback;
    }
  };

  u.save = function (key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  };

  u.copyText = function (text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return new Promise(function (resolve, reject) {
      try { legacyCopy(text); resolve(); } catch (e) { reject(e); }
    });
  };

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok) throw new Error('Copy failed');
  }

  u.download = function (filename, text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };

  var toastTimer = null;
  u.toast = function (message) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, 1800);
  };

  /* Copy a pattern's template in the given language and flash feedback on the button. */
  u.copyTemplate = function (pattern, langId, button) {
    var list = DP.templatesFor(pattern);
    var t = null;
    for (var i = 0; i < list.length; i++) if (list[i].lang.id === langId) t = list[i];
    if (!t) t = list[0];
    return u.copyText(t.code).then(function () {
      u.flash(button, 'Copied');
      u.toast(pattern.name + ' ' + t.lang.label + ' template copied');
    }, function () {
      u.toast('Could not copy. Select the code and press Ctrl+C.');
    });
  };

  u.flash = function (button, label) {
    if (!button) return;
    var labelEl = button.querySelector('.btn-label') || button;
    if (!button.dataset.label) button.dataset.label = labelEl.textContent;
    labelEl.textContent = label;
    button.classList.add('is-done');
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(function () {
      labelEl.textContent = button.dataset.label;
      button.classList.remove('is-done');
    }, 1500);
  };

  u.setHash = function (hash) {
    var next = '#' + hash;
    if (location.hash !== next) history.replaceState(null, '', next);
  };

  u.icons = {
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
    cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    chip: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>'
  };
})(window.DP);
