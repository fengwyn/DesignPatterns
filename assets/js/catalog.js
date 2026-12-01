/* Catalog view: category tabs, pattern accordion, per-pattern sections and templates. */
(function (DP) {
  'use strict';

  var u = DP.util;
  var esc = u.esc;
  var fmt = u.fmt;

  var SUBTABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'template', label: 'Template' },
    { id: 'embedded', label: 'Embedded use cases' }
  ];

  var state = {
    category: validCategory(u.load('dp-category', 'creational')),
    query: '',
    sub: validSub(u.load('dp-subtab', 'overview')),
    lang: u.load('dp-lang', 'cpp'),
    open: {}
  };

  var tabsEl, bodyEl, searchEl, searchTimer;

  function validCategory(id) { return DP.getCategory(id) ? id : 'creational'; }
  function validSub(id) { return SUBTABS.some(function (s) { return s.id === id; }) ? id : 'overview'; }

  function byName(a, b) { return a.name.localeCompare(b.name); }

  function patternsIn(cat) {
    return DP.patterns.filter(function (p) { return p.category === cat; }).sort(byName);
  }

  /* ---------- Search ---------- */

  function haystack(p) {
    if (p._hay) return p._hay;
    p._hay = {
      name: (p.name + ' ' + (p.aka || []).join(' ')).toLowerCase(),
      keys: (p.keywords || []).join(' ').toLowerCase(),
      body: u.plain([
        p.intent, p.problem, p.solution, p.category, p.cStyle,
        (p.applicability || []).join(' '),
        p.embedded.useCases.map(function (x) { return x.title + ' ' + x.text; }).join(' '),
        (p.embedded.notes || []).join(' ')
      ].join(' ')).toLowerCase()
    };
    return p._hay;
  }

  function search(query) {
    var terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return DP.patterns.map(function (p) {
      var h = haystack(p);
      var score = 0;
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        if (h.name.indexOf(t) !== -1) score += 10;
        else if (h.keys.indexOf(t) !== -1) score += 5;
        else if (h.body.indexOf(t) !== -1) score += 1;
        else return null;                         // every term must match somewhere
      }
      return { p: p, score: score };
    }).filter(Boolean).sort(function (a, b) {
      return b.score - a.score || byName(a.p, b.p);
    }).map(function (r) { return r.p; });
  }

  /* ---------- Rendering ---------- */

  function renderTabs() {
    tabsEl.innerHTML = DP.categories.map(function (c) {
      var selected = !state.query && c.id === state.category;
      return '<button type="button" role="tab" class="cat-tab cat-' + c.id + '" id="tab-' + c.id + '"' +
        ' data-cat="' + c.id + '" aria-selected="' + selected + '" aria-controls="catalog-body"' +
        ' tabindex="' + (selected || (state.query && c.id === state.category) ? 0 : -1) + '">' +
        '<span class="cat-tab-top"><span class="cat-dot" aria-hidden="true"></span>' +
        '<span class="cat-name">' + esc(c.name) + '</span>' +
        '<span class="cat-count">' + patternsIn(c.id).length + '</span></span>' +
        '<span class="cat-tagline">' + esc(c.tagline) + '</span>' +
        '</button>';
    }).join('');
  }

  function renderList() {
    var list, head;
    if (state.query) {
      list = search(state.query);
      head = '<div class="list-head is-search"><p>' +
        (list.length ? list.length + ' pattern' + (list.length === 1 ? '' : 's') + ' match' + (list.length === 1 ? 'es' : '') :
          'No patterns match') +
        ' <strong>' + esc(state.query) + '</strong></p>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="clear-search">Clear search</button></div>';
    } else {
      var cat = DP.getCategory(state.category);
      list = patternsIn(state.category);
      head = '<div class="list-head cat-' + cat.id + '"><p>' + esc(cat.summary) + '</p></div>';
    }

    var items = state.query ? list.map(renderItem).join('') : renderGrouped(DP.getCategory(state.category), list);
    if (!list.length) {
      items = '<div class="empty"><p>Try a broader word, or use <a href="#tree">Find a pattern</a> to start from your problem.</p></div>';
    }
    if (state.query) bodyEl.removeAttribute('aria-labelledby');
    else bodyEl.setAttribute('aria-labelledby', 'tab-' + state.category);
    bodyEl.innerHTML = head + '<div class="pattern-list">' + items + '</div>';

    list.forEach(function (p) { if (state.open[p.id]) setOpen(p.id, true, { silent: true }); });
  }

  /* Categories with `groups` show a small heading above each group of patterns. */
  function renderGrouped(cat, list) {
    if (!cat.groups) return list.map(renderItem).join('');
    return cat.groups.map(function (g) {
      var members = list.filter(function (p) { return p.group === g.id; });
      if (!members.length) return '';
      var headId = 'group-' + cat.id + '-' + g.id;
      return '<div class="pattern-group cat-' + cat.id + '" role="group" aria-labelledby="' + headId + '">' +
        '<p class="group-head" id="' + headId + '"><span>' + esc(g.name) + '</span>' +
        '<span class="group-count">' + members.length + '</span></p>' +
        members.map(renderItem).join('') + '</div>';
    }).join('');
  }

  function renderItem(p) {
    var langs = DP.templatesFor(p)
      .filter(function (t) { return !t.lang.generate; })
      .map(function (t) { return '<span class="lang-pill">' + esc(t.lang.label) + '</span>'; }).join('');
    var aka = p.aka && p.aka.length ? '<span class="pattern-aka">aka ' + esc(p.aka.join(', ')) + '</span>' : '';
    var badge = state.query ? '<span class="cat-badge cat-' + p.category + '">' + esc(DP.getCategory(p.category).name) + '</span>' : '';
    return '<article class="pattern cat-' + p.category + '" id="pattern-' + p.id + '" data-id="' + p.id + '">' +
      '<h2 class="pattern-h">' +
      '<button type="button" class="pattern-toggle" aria-expanded="false" aria-controls="pattern-body-' + p.id + '">' +
      '<span class="pattern-title"><span class="pattern-name">' + esc(p.name) + '</span>' + badge + aka + '</span>' +
      '<span class="pattern-intent">' + fmt(p.intent) + '</span>' +
      '<span class="pattern-meta">' + langs + '<span class="chev" aria-hidden="true">' + u.icons.chevron + '</span></span>' +
      '</button></h2>' +
      '<div class="pattern-body" id="pattern-body-' + p.id + '" hidden></div>' +
      '</article>';
  }

  function renderBody(p) {
    var tabs = SUBTABS.map(function (s) {
      var sel = s.id === state.sub;
      return '<button type="button" role="tab" class="subtab" data-sub="' + s.id + '" aria-selected="' + sel + '"' +
        ' tabindex="' + (sel ? 0 : -1) + '">' + esc(s.label) + '</button>';
    }).join('');
    return '<div class="subtabs" role="tablist" aria-label="' + esc(p.name) + ' sections">' + tabs + '</div>' +
      '<div class="subpanel" role="tabpanel" data-panel="overview"' + (state.sub === 'overview' ? '' : ' hidden') + '>' + renderOverview(p) + '</div>' +
      '<div class="subpanel" role="tabpanel" data-panel="template"' + (state.sub === 'template' ? '' : ' hidden') + '>' + renderTemplate(p) + '</div>' +
      '<div class="subpanel" role="tabpanel" data-panel="embedded"' + (state.sub === 'embedded' ? '' : ' hidden') + '>' + renderEmbedded(p) + '</div>';
  }

  function list(items, cls) {
    return '<ul class="' + (cls || 'bullets') + '">' + items.map(function (x) { return '<li>' + fmt(x) + '</li>'; }).join('') + '</ul>';
  }

  function relatedChips(ids) {
    return '<div class="chips">' + ids.map(function (id) {
      var r = DP.getPattern(id);
      if (!r) return '';
      return '<a class="chip cat-' + r.category + '" href="#pattern/' + r.id + '" title="' + esc(u.plain(r.intent)) + '">' +
        '<span class="cat-dot" aria-hidden="true"></span>' + esc(r.name) + '</a>';
    }).join('') + '</div>';
  }

  function renderOverview(p) {
    var lang = currentLang(p);
    var participants = '<dl class="participants">' + p.participants.map(function (x) {
      return '<div><dt>' + esc(x[0]) + '</dt><dd>' + fmt(x[1]) + '</dd></div>';
    }).join('') + '</dl>';
    var tradeoffs = '<ul class="tradeoffs">' +
      p.pros.map(function (x) { return '<li class="pro"><span class="ti" aria-label="Benefit">' + u.icons.check + '</span>' + fmt(x) + '</li>'; }).join('') +
      p.cons.map(function (x) { return '<li class="con"><span class="ti" aria-label="Cost">' + u.icons.cross + '</span>' + fmt(x) + '</li>'; }).join('') +
      '</ul>';

    return '<div class="intent-box"><div><span class="eyebrow">Intent</span><p>' + fmt(p.intent) + '</p></div>' +
      '<button type="button" class="btn btn-primary btn-sm" data-action="quick-copy">' + u.icons.copy +
      '<span class="btn-label">Copy ' + esc(lang.label) + ' template</span></button></div>' +
      '<div class="ov-grid"><div class="ov-main">' +
      '<section><h3>Problem</h3><p>' + fmt(p.problem) + '</p></section>' +
      '<section><h3>Solution</h3><p>' + fmt(p.solution) + '</p></section>' +
      '<section><h3>Use it when</h3>' + list(p.applicability) + '</section>' +
      '</div><div class="ov-side">' +
      '<section><h3>Participants</h3>' + participants + '</section>' +
      '<section><h3>Trade-offs</h3>' + tradeoffs + '</section>' +
      '<section><h3>Related patterns</h3>' + relatedChips(p.related) + '</section>' +
      '</div></div>';
  }

  function currentLang(p) {
    var list = DP.templatesFor(p);
    for (var i = 0; i < list.length; i++) if (list[i].lang.id === state.lang) return list[i].lang;
    return list[0].lang;
  }

  function renderTemplate(p) {
    var list = DP.templatesFor(p);
    var active = currentLang(p);
    var t = list.filter(function (x) { return x.lang.id === active.id; })[0];

    var switcher = list.map(function (x) {
      var sel = x.lang.id === active.id;
      return '<button type="button" role="tab" class="lang-tab" data-lang="' + x.lang.id + '" aria-selected="' + sel + '"' +
        ' tabindex="' + (sel ? 0 : -1) + '">' + esc(x.lang.label) + '</button>';
    }).join('');

    var missing = '';
    if (active.id !== state.lang) {
      var wanted = DP.languages.filter(function (l) { return l.id === state.lang; })[0];
      var cat = DP.getCategory(p.category);
      if (wanted && !DP.categoryHasLanguage(p.category, wanted.id)) {
        var offered = DP.languages.filter(function (l) { return !l.generate && DP.categoryHasLanguage(p.category, l.id); })
          .map(function (l) { return l.label; });
        missing = '<p class="tpl-missing">' + esc(cat.name) + ' patterns come with ' + esc(offered.join(' and ')) +
          ' templates only, so this shows ' + esc(active.label) + '.</p>';
      } else if (wanted) {
        missing = '<p class="tpl-missing">There is no ' + esc(wanted.label) + ' template for ' + esc(p.name) +
          ' yet, so this shows ' + esc(active.label) + '. The <button type="button" class="linklike" data-sub="embedded">Embedded use cases</button> tab describes the ' +
          esc(wanted.label) + ' approach.</p>';
      }
    }

    var lines = t.code.split('\n').length - 1;
    return '<div class="tpl-bar">' +
      '<div class="lang-switch" role="tablist" aria-label="Template language">' + switcher + '</div>' +
      '<div class="tpl-actions">' +
      '<button type="button" class="btn btn-sm" data-action="download">' + u.icons.download + '<span class="btn-label">Download</span></button>' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="copy">' + u.icons.copy + '<span class="btn-label">Copy</span></button>' +
      '</div></div>' +
      missing +
      '<p class="tpl-note">' + esc(active.note) + ' <span class="tpl-lines">' + lines + ' lines</span></p>' +
      '<div class="code-wrap"><pre class="code lang-' + active.id + '" tabindex="0" aria-label="' + esc(p.name + ' ' + active.label + ' template') + '"><code>' +
      DP.highlight(t.code, active.id) + '</code></pre></div>';
  }

  function renderEmbedded(p) {
    var hasC = DP.templatesFor(p).some(function (t) { return t.lang.id === 'c'; });
    var cases = p.embedded.useCases.map(function (c, i) {
      return '<article class="uc"><span class="uc-num" aria-hidden="true">' + (i + 1) + '</span>' +
        '<h3>' + fmt(c.title) + '</h3><p>' + fmt(c.text) + '</p></article>';
    }).join('');
    return '<div class="uc-grid">' + cases + '</div>' +
      '<div class="emb-grid">' +
      '<section class="emb-box"><h3>' + u.icons.chip + 'Firmware considerations</h3>' + list(p.embedded.notes || []) + '</section>' +
      '<section class="emb-box"><h3><span class="c-mark" aria-hidden="true">C</span>In C</h3><p>' + fmt(p.cStyle) + '</p>' +
      (hasC ? '<button type="button" class="btn btn-sm" data-action="show-c">Open the C template</button>' : '') +
      '</section></div>';
  }

  /* ---------- Behavior ---------- */

  function articleOf(el) { return el.closest('.pattern'); }

  function setOpen(id, open, opts) {
    opts = opts || {};
    var art = document.getElementById('pattern-' + id);
    if (!art) return;
    var btn = art.querySelector('.pattern-toggle');
    var body = art.querySelector('.pattern-body');
    if (open && !body.firstChild) body.innerHTML = renderBody(DP.getPattern(id));
    body.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    art.classList.toggle('is-open', open);
    if (open) state.open[id] = true; else delete state.open[id];
    if (!opts.silent) {
      u.setHash(open ? 'pattern/' + id : 'catalog/' + state.category);
      // If the opened pattern sits low on the screen, bring its content into view.
      if (open && art.getBoundingClientRect().top > window.innerHeight * 0.55) {
        var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        art.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
      }
    }
  }

  function showSub(art, sub) {
    state.sub = validSub(sub);
    u.save('dp-subtab', state.sub);
    art.querySelectorAll('.subtab').forEach(function (b) {
      var sel = b.dataset.sub === state.sub;
      b.setAttribute('aria-selected', String(sel));
      b.tabIndex = sel ? 0 : -1;
    });
    art.querySelectorAll('.subpanel').forEach(function (panel) {
      panel.hidden = panel.dataset.panel !== state.sub;
    });
  }

  function setLang(langId) {
    state.lang = langId;
    u.save('dp-lang', langId);
    // Re-render the language-dependent parts of every open pattern.
    document.querySelectorAll('.pattern.is-open').forEach(function (art) {
      var p = DP.getPattern(art.dataset.id);
      var tpl = art.querySelector('[data-panel="template"]');
      var ov = art.querySelector('[data-panel="overview"]');
      if (tpl) tpl.innerHTML = renderTemplate(p);
      if (ov) ov.innerHTML = renderOverview(p);
    });
  }

  function onBodyClick(e) {
    var t = e.target;
    var art = articleOf(t);
    var el;

    if ((el = t.closest('.pattern-toggle'))) {
      var id = art.dataset.id;
      setOpen(id, !state.open[id]);
      return;
    }
    if ((el = t.closest('[data-action="clear-search"]'))) {
      clearSearch();
      searchEl.focus();
      return;
    }
    if (!art) return;
    var p = DP.getPattern(art.dataset.id);

    if ((el = t.closest('[data-sub]'))) {
      showSub(art, el.dataset.sub);
      if (!el.classList.contains('subtab')) {
        var tab = art.querySelector('.subtab[data-sub="' + el.dataset.sub + '"]');
        if (tab) tab.focus();
      }
    } else if ((el = t.closest('[data-lang]'))) {
      setLang(el.dataset.lang);
      var again = art.querySelector('.lang-tab[data-lang="' + el.dataset.lang + '"]');
      if (again) again.focus();
    } else if ((el = t.closest('[data-action="copy"]'))) {
      u.copyTemplate(p, currentLang(p).id, el);
    } else if ((el = t.closest('[data-action="quick-copy"]'))) {
      u.copyTemplate(p, currentLang(p).id, el);
    } else if ((el = t.closest('[data-action="download"]'))) {
      var lang = currentLang(p);
      var tpl = DP.templatesFor(p).filter(function (x) { return x.lang.id === lang.id; })[0];
      u.download(p.id + (lang.id === 'sheet' ? '-use-case' : '') + '.' + lang.ext, tpl.code);
    } else if ((el = t.closest('[data-action="show-c"]'))) {
      setLang('c');
      showSub(art, 'template');
      var cTab = art.querySelector('.lang-tab[data-lang="c"]');
      if (cTab) cTab.focus();
    }
  }

  /* Arrow-key navigation inside any role="tablist". */
  function onTablistKey(e) {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) === -1) return;
    var tablist = e.target.closest('[role="tablist"]');
    if (!tablist || e.target.getAttribute('role') !== 'tab') return;
    var tabs = Array.prototype.slice.call(tablist.querySelectorAll('[role="tab"]'));
    var i = tabs.indexOf(e.target);
    var next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 :
      (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    tabs[next].click();
    var again = tablist.querySelectorAll('[role="tab"]')[next];
    if (again) again.focus();
  }

  function onTabClick(e) {
    var b = e.target.closest('[data-cat]');
    if (!b) return;
    if (state.query) { state.query = ''; searchEl.value = ''; }
    showCategory(b.dataset.cat);
    u.setHash('catalog/' + state.category);
  }

  function clearSearch() {
    state.query = '';
    searchEl.value = '';
    renderTabs();
    renderList();
  }

  function onSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.query = searchEl.value.trim();
      renderTabs();
      renderList();
    }, 80);
  }

  /* ---------- Public API ---------- */

  function showCategory(id) {
    if (id && DP.getCategory(id)) {
      state.category = id;
      u.save('dp-category', id);
    }
    renderTabs();
    renderList();
  }

  function openPattern(id) {
    var p = DP.getPattern(id);
    if (!p) { showCategory(state.category); return; }
    state.query = '';
    searchEl.value = '';
    state.category = p.category;
    u.save('dp-category', p.category);
    renderTabs();
    renderList();
    setOpen(id, true, { silent: true });
    var art = document.getElementById('pattern-' + id);
    if (art) {
      requestAnimationFrame(function () {
        art.scrollIntoView({ block: 'start' });
        art.querySelector('.pattern-toggle').focus({ preventScroll: true });
      });
    }
  }

  function init() {
    tabsEl = document.getElementById('cat-tabs');
    bodyEl = document.getElementById('catalog-body');
    searchEl = document.getElementById('search');
    bodyEl.setAttribute('role', 'tabpanel');

    tabsEl.addEventListener('click', onTabClick);
    tabsEl.addEventListener('keydown', onTablistKey);
    bodyEl.addEventListener('click', onBodyClick);
    bodyEl.addEventListener('keydown', onTablistKey);
    searchEl.addEventListener('input', onSearch);
    searchEl.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') clearSearch();
    });
    document.addEventListener('keydown', function (e) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (e.key === '/' && !typing && !document.getElementById('view-catalog').hidden) {
        e.preventDefault();
        searchEl.focus();
      }
    });
  }

  DP.catalog = {
    init: init,
    showCategory: showCategory,
    openPattern: openPattern,
    currentCategory: function () { return state.category; },
    preferredLang: function () { return state.lang; },
    onTablistKey: onTablistKey
  };
})(window.DP);
