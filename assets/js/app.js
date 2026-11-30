/* App shell: hash routing between the two views, and the theme toggle. */
(function (DP) {
  'use strict';

  var u = DP.util;
  var currentView = null;

  function showView(name) {
    var changed = name !== currentView;
    currentView = name;
    ['catalog', 'tree'].forEach(function (v) {
      document.getElementById('view-' + v).hidden = v !== name;
    });
    document.querySelectorAll('.view-nav a').forEach(function (a) {
      var active = a.dataset.view === name;
      a.classList.toggle('is-active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = (name === 'tree' ? 'Find a Pattern' : 'Design Patterns Catalog');
    return changed;
  }

  /*
   * Routes:
   *   #catalog[/<category>]   catalog, one category tab
   *   #pattern/<id>           catalog with that pattern open
   *   #tree[/<node-id>]       guided decision tree, optionally at a node
   *   #tree/checklist         problem checklist
   */
  function route() {
    var hash = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    var parts = hash.split('/');
    var view = parts[0];
    var arg = parts.slice(1).join('/');

    if (view === 'tree') {
      if (showView('tree')) window.scrollTo(0, 0);
      DP.tree.show(arg);
    } else if (view === 'pattern') {
      showView('catalog');
      DP.catalog.openPattern(arg);
    } else {
      if (showView('catalog')) window.scrollTo(0, 0);
      DP.catalog.showCategory(view === 'catalog' ? arg : '');
    }
  }

  /* ---------- Theme ---------- */

  function systemTheme() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') || systemTheme();
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('dp-theme', theme); } catch (e) { /* ignore */ }
    var btn = document.querySelector('.theme-toggle');
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  }

  function init() {
    DP.catalog.init();
    DP.tree.init();

    var toggle = document.querySelector('.theme-toggle');
    toggle.addEventListener('click', function () {
      setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });
    toggle.setAttribute('aria-label', currentTheme() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

    window.addEventListener('hashchange', route);
    route();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.DP);
