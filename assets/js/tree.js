/* "Find a pattern" view: a guided decision tree drawn as a graph, plus a multi-select problem checklist. */
(function (DP) {
  'use strict';

  var u = DP.util;
  var esc = u.esc;
  var fmt = u.fmt;
  var tree = DP.decisionTree;

  /* ---------- Tree index ---------- */

  var index = {};
  (function walk(node, parent) {
    index[node.id] = { node: node, parent: parent };
    (node.children || []).forEach(function (c) { walk(c, node); });
  })(tree, null);

  function leavesUnder(node) {
    if (node.result) return [node];
    var out = [];
    node.children.forEach(function (c) { out = out.concat(leavesUnder(c)); });
    return out;
  }

  function patternsUnder(node) {
    var seen = {};
    var out = [];
    leavesUnder(node).forEach(function (leaf) {
      leaf.result.patterns.forEach(function (id) {
        if (!seen[id]) { seen[id] = true; out.push(id); }
      });
    });
    return out;
  }

  function pathTo(id) {
    var out = [];
    var e = index[id];
    while (e && e.parent) {
      out.unshift(e.node.id);
      e = index[e.parent.id];
    }
    return out;
  }

  /* ---------- State ---------- */

  var state = {
    mode: 'guided',
    path: [],
    checked: u.load('dp-checked', []).filter(function (id) { return index[id] && index[id].node.result; })
  };
  var els = {};
  var drawQueued = false;

  function lastNode() {
    return state.path.length ? index[state.path[state.path.length - 1]].node : tree;
  }

  function syncHash() {
    if (state.mode === 'checklist') u.setHash('tree/checklist');
    else u.setHash(state.path.length ? 'tree/' + state.path[state.path.length - 1] : 'tree');
  }

  /* ---------- Guided tree: columns ---------- */

  function columns() {
    var cols = [{ kind: 'start' }];
    var parent = tree;
    for (var depth = 0; parent.children; depth++) {
      var selected = state.path[depth] || null;
      cols.push({ kind: 'options', parent: parent, selected: selected, step: depth + 1 });
      if (!selected) break;
      parent = index[selected].node;
    }
    if (parent.result) cols.push({ kind: 'patterns', leaf: parent });
    return cols;
  }

  function renderStartCol(isLast) {
    var n = DP.patterns.length;
    return '<div class="g-col g-col-start' + (isLast ? ' is-last' : '') + '" data-col="0">' +
      '<div class="g-head"><span class="g-step">Start</span></div>' +
      '<div class="g-nodes"><button type="button" class="g-node g-node-start is-selected" data-node="root">' +
      '<span class="g-label">Your problem</span><span class="g-hint">' + n + ' patterns</span></button></div></div>';
  }

  function renderOptionsCol(col, ci, isLast) {
    var nodes = col.parent.children.map(function (n) {
      var selected = col.selected === n.id;
      var dim = col.selected && !selected;
      var meta = n.result
        ? '<span class="g-meta">' + u.icons.arrow + 'Suggestion</span>'
        : '<span class="g-meta">' + patternsUnder(n).length + ' patterns</span>';
      return '<button type="button" class="g-node' + (selected ? ' is-selected' : '') + (dim ? ' is-dim' : '') + '"' +
        ' data-node="' + n.id + '" data-col="' + ci + '" aria-pressed="' + selected + '">' +
        '<span class="g-label">' + fmt(n.label) + '</span>' +
        (n.hint ? '<span class="g-hint">' + fmt(n.hint) + '</span>' : '') + meta + '</button>';
    }).join('');
    return '<div class="g-col' + (isLast ? ' is-last' : '') + '" data-col="' + ci + '">' +
      '<div class="g-head"><span class="g-step">Step ' + col.step + '</span><span class="g-q">' + fmt(col.parent.question) + '</span></div>' +
      '<div class="g-nodes" role="group" aria-label="' + esc(u.plain(col.parent.question)) + '">' + nodes + '</div></div>';
  }

  function patternNode(id, primary) {
    var p = DP.getPattern(id);
    var cat = DP.getCategory(p.category);
    return '<a class="g-node g-pattern cat-' + p.category + (primary ? ' is-primary' : ' is-also') + '" href="#pattern/' + p.id + '"' +
      ' data-pattern="' + p.id + '" title="Open ' + esc(p.name) + ' in the catalog">' +
      '<span class="g-kicker">' + (primary ? 'Suggested' : 'Also consider') + '</span>' +
      '<span class="g-label">' + esc(p.name) + '</span>' +
      '<span class="g-hint">' + esc(cat.name) + '</span></a>';
  }

  function renderPatternsCol(col, ci) {
    var r = col.leaf.result;
    var nodes = r.patterns.map(function (id) { return patternNode(id, true); }).join('') +
      (r.also || []).map(function (id) { return patternNode(id, false); }).join('');
    return '<div class="g-col g-col-patterns is-last" data-col="' + ci + '">' +
      '<div class="g-head"><span class="g-step">Result</span><span class="g-q">Patterns to use</span></div>' +
      '<div class="g-nodes">' + nodes + '</div></div>';
  }

  function renderGraph() {
    var cols = columns();
    els.cols.innerHTML = cols.map(function (col, ci) {
      var isLast = ci === cols.length - 1;
      if (col.kind === 'start') return renderStartCol(isLast);
      if (col.kind === 'options') return renderOptionsCol(col, ci, isLast);
      return renderPatternsCol(col, ci);
    }).join('');
    queueDraw();
  }

  /* ---------- Guided tree: edges ---------- */

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(function () {
      drawQueued = false;
      drawEdges();
    });
  }

  function drawEdges() {
    var graph = els.graph;
    if (!graph || !graph.offsetParent) return;      // hidden view: nothing to measure
    var g = graph.getBoundingClientRect();
    var w = graph.scrollWidth;
    var h = graph.scrollHeight;
    var svg = els.edges;
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);

    function rect(el) {
      var r = el.getBoundingClientRect();
      return { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height };
    }

    var paths = [];
    var cols = els.cols.querySelectorAll('.g-col');
    for (var i = 1; i < cols.length; i++) {
      var from = cols[i - 1].querySelector('.g-node.is-selected');
      if (!from) continue;
      var a = rect(from);
      cols[i].querySelectorAll('.g-node').forEach(function (to) {
        var b = rect(to);
        if (!b.w || !b.h) return;                  // hidden on narrow screens
        var cls = 'edge';
        var weight = 0;
        if (to.classList.contains('g-pattern')) {
          cls += (to.classList.contains('is-primary') ? ' is-pattern' : ' is-also') + ' cat-' + DP.getPattern(to.dataset.pattern).category;
          weight = to.classList.contains('is-primary') ? 2 : 1;
        } else if (to.classList.contains('is-selected')) {
          cls += ' is-active';
          weight = 3;
        }
        paths.push({ d: edgePath(a, b), cls: cls, weight: weight });
      });
    }
    paths.sort(function (x, y) { return x.weight - y.weight; });   // highlighted edges on top
    svg.innerHTML = paths.map(function (p) {
      return '<path class="' + p.cls + '" d="' + p.d + '"/>';
    }).join('');
  }

  function edgePath(a, b) {
    var f = function (n) { return Math.round(n * 10) / 10; };
    if (b.x >= a.x + a.w - 1) {
      // Columns side by side: a smooth curve from the right edge to the left edge.
      var x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, dx = (x2 - x1) / 2;
      return 'M' + f(x1) + ' ' + f(y1) + ' C' + f(x1 + dx) + ' ' + f(y1) + ' ' + f(x2 - dx) + ' ' + f(y2) + ' ' + f(x2) + ' ' + f(y2);
    }
    // Columns stacked (narrow screens): an elbow through the left gutter.
    var rail = b.x - 14, ya = a.y + a.h / 2, yb = b.y + b.h / 2, r = Math.min(8, Math.abs(yb - ya) / 2);
    return 'M' + f(a.x) + ' ' + f(ya) + ' H' + f(rail + r) +
      ' Q' + f(rail) + ' ' + f(ya) + ' ' + f(rail) + ' ' + f(ya + r) +
      ' V' + f(yb - r) +
      ' Q' + f(rail) + ' ' + f(yb) + ' ' + f(rail + r) + ' ' + f(yb) +
      ' H' + f(b.x);
  }

  /* ---------- Guided tree: breadcrumbs and result ---------- */

  function renderCrumbs() {
    var parts = ['<button type="button" class="crumb" data-crumb="0">Start</button>'];
    state.path.forEach(function (id, i) {
      parts.push('<span class="crumb-sep" aria-hidden="true">' + u.icons.chevron + '</span>');
      var current = i === state.path.length - 1;
      parts.push('<button type="button" class="crumb' + (current ? ' is-current' : '') + '" data-crumb="' + (i + 1) + '"' +
        (current ? ' aria-current="step"' : '') + '>' + fmt(index[id].node.label) + '</button>');
    });
    els.crumbs.innerHTML = parts.join('');
    els.reset.hidden = state.path.length === 0;
  }

  function resultCard(id) {
    var p = DP.getPattern(id);
    var cat = DP.getCategory(p.category);
    var uc = p.embedded.useCases[0];
    var lang = DP.catalog.preferredLang();
    var langLabel = (DP.templatesFor(p).filter(function (t) { return t.lang.id === lang; })[0] || DP.templatesFor(p)[0]).lang.label;
    return '<article class="rcard cat-' + p.category + '">' +
      '<span class="cat-badge cat-' + p.category + '">' + esc(cat.name) + '</span>' +
      '<h3>' + esc(p.name) + '</h3>' +
      '<p>' + fmt(p.intent) + '</p>' +
      '<p class="rcard-uc"><span class="eyebrow">In firmware</span>' + fmt(uc.title) + '. ' + fmt(uc.text) + '</p>' +
      '<div class="rcard-actions">' +
      '<a class="btn btn-sm" href="#pattern/' + p.id + '">Open pattern' + u.icons.arrow + '</a>' +
      '<button type="button" class="btn btn-sm btn-primary" data-copy="' + p.id + '">' + u.icons.copy +
      '<span class="btn-label">Copy ' + esc(langLabel) + ' template</span></button>' +
      '</div></article>';
  }

  function chip(id) {
    var p = DP.getPattern(id);
    return '<a class="chip cat-' + p.category + '" href="#pattern/' + p.id + '" title="' + esc(u.plain(p.intent)) + '">' +
      '<span class="cat-dot" aria-hidden="true"></span>' + esc(p.name) + '</a>';
  }

  function renderResult() {
    var node = lastNode();
    if (node.result) {
      var r = node.result;
      var names = r.patterns.map(function (id) { return DP.getPattern(id).name; }).join(' + ');
      els.result.innerHTML = '<div class="result">' +
        '<div class="result-head"><span class="eyebrow">Suggestion for "' + esc(u.plain(node.label)) + '"</span>' +
        '<h2>' + esc(names) + '</h2><p class="why">' + fmt(r.why) + '</p></div>' +
        '<div class="result-cards">' + r.patterns.map(resultCard).join('') + '</div>' +
        (r.also && r.also.length ? '<div class="also"><span class="eyebrow">Also consider</span><div class="chips">' + r.also.map(chip).join('') + '</div></div>' : '') +
        '</div>';
      return;
    }
    var ids = patternsUnder(node);
    var title = state.path.length ? ids.length + ' patterns still in play' : 'All ' + ids.length + ' patterns are in play';
    els.result.innerHTML = '<div class="inplay"><div><span class="eyebrow">' + esc(title) + '</span>' +
      '<p>' + (state.path.length ? 'Keep choosing in the graph to narrow it down.' : 'Choose the kind of problem in the graph to start narrowing it down.') + '</p></div>' +
      '<div class="chips">' + ids.sort(function (a, b) {
        return DP.getPattern(a).name.localeCompare(DP.getPattern(b).name);
      }).map(chip).join('') + '</div></div>';
  }

  function renderGuided(focusId) {
    renderGraph();
    renderCrumbs();
    renderResult();
    if (focusId) {
      var el = els.cols.querySelector('[data-node="' + focusId + '"]');
      if (el) el.focus({ preventScroll: true });
    }
    revealLatest();
  }

  function revealLatest() {
    requestAnimationFrame(function () {
      var cols = els.cols.querySelectorAll('.g-col');
      var last = cols[cols.length - 1];
      if (!last) return;
      var stacked = window.matchMedia('(max-width: 759px)').matches;
      if (stacked) {
        var r = last.getBoundingClientRect();
        if (r.top > window.innerHeight * 0.6 || r.top < 70) {
          window.scrollTo({ top: window.scrollY + r.top - 90, behavior: smoothBehavior() });
        }
      } else {
        els.scroller.scrollTo({ left: els.scroller.scrollWidth, behavior: smoothBehavior() });
      }
    });
  }

  function smoothBehavior() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  }

  function choose(id, ci) {
    var depth = ci - 1;
    if (state.path[depth] === id) state.path = state.path.slice(0, depth);      // tap again to undo
    else state.path = state.path.slice(0, depth).concat(id);
    syncHash();
    renderGuided(id);
  }

  /* ---------- Checklist mode ---------- */

  /* One checklist group per top-level answer, or per child of one that sets `checklistPrefix`. */
  function checklistGroups() {
    var groups = [];
    tree.children.forEach(function (top) {
      if (top.checklistPrefix && top.children) {
        top.children.forEach(function (c) {
          groups.push({ label: top.checklistPrefix + ': ' + c.label, leaves: leavesUnder(c) });
        });
      } else {
        groups.push({ label: top.label, leaves: leavesUnder(top) });
      }
    });
    return groups;
  }

  function renderChecklist() {
    els.groups.innerHTML = checklistGroups().map(function (group) {
      return '<fieldset class="cl-group"><legend>' + fmt(group.label) + '</legend>' +
        group.leaves.map(function (leaf) {
          var checked = state.checked.indexOf(leaf.id) !== -1;
          return '<label class="cl-item"><input type="checkbox" value="' + leaf.id + '"' + (checked ? ' checked' : '') + '>' +
            '<span class="cl-text"><span class="cl-label">' + fmt(leaf.label) + '</span>' +
            (leaf.hint ? '<span class="cl-hint">' + fmt(leaf.hint) + '</span>' : '') + '</span></label>';
        }).join('') + '</fieldset>';
    }).join('');
    renderChecklistResults();
  }

  function renderChecklistResults() {
    if (!state.checked.length) {
      els.clResults.innerHTML = '<span class="eyebrow">Suggested patterns</span>' +
        '<p class="cl-empty">Tick every problem that applies to your design. Patterns that solve several of them rise to the top.</p>';
      return;
    }
    var scores = {};
    function add(id, points, leaf, primary) {
      var s = scores[id] || (scores[id] = { id: id, score: 0, strong: [], weak: [] });
      s.score += points;
      (primary ? s.strong : s.weak).push(u.plain(leaf.label));
    }
    state.checked.forEach(function (leafId) {
      var leaf = index[leafId].node;
      leaf.result.patterns.forEach(function (id) { add(id, 3, leaf, true); });
      (leaf.result.also || []).forEach(function (id) { add(id, 1, leaf, false); });
    });
    var ranked = Object.keys(scores).map(function (k) { return scores[k]; }).sort(function (a, b) {
      return b.score - a.score || DP.getPattern(a.id).name.localeCompare(DP.getPattern(b.id).name);
    });
    var max = ranked[0].score;

    var rows = ranked.map(function (s) {
      var p = DP.getPattern(s.id);
      var strong = s.strong.length > 0;
      var why = strong ? 'Solves: ' + s.strong.join('; ') : 'Related to: ' + s.weak.join('; ');
      return '<li><a class="rank-row cat-' + p.category + '" href="#pattern/' + p.id + '">' +
        '<span class="rank-name"><span class="cat-dot" aria-hidden="true"></span>' + esc(p.name) + '</span>' +
        '<span class="rank-tag' + (strong ? ' is-strong' : '') + '">' + (strong ? 'Strong match' : 'Worth a look') + '</span>' +
        '<span class="rank-bar" aria-hidden="true"><span style="width:' + Math.max(8, Math.round(100 * s.score / max)) + '%"></span></span>' +
        '<span class="rank-why">' + esc(why) + '</span></a></li>';
    }).join('');

    els.clResults.innerHTML = '<div class="cl-results-head"><span class="eyebrow">Suggested patterns</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="clear-checks">Clear</button></div>' +
      '<p class="cl-summary">Based on ' + state.checked.length + ' problem' + (state.checked.length === 1 ? '' : 's') + '.</p>' +
      '<ol class="rank">' + rows + '</ol>';
  }

  /* ---------- Mode switching ---------- */

  function setMode(mode) {
    state.mode = mode === 'checklist' ? 'checklist' : 'guided';
    els.modeBtns.forEach(function (b) {
      var sel = b.dataset.mode === state.mode;
      b.setAttribute('aria-selected', String(sel));
      b.tabIndex = sel ? 0 : -1;
    });
    els.guided.hidden = state.mode !== 'guided';
    els.checklist.hidden = state.mode !== 'checklist';
    if (state.mode === 'guided') renderGuided();
    else renderChecklist();
  }

  /* ---------- Public API ---------- */

  function show(arg) {
    if (arg === 'checklist') {
      setMode('checklist');
    } else if (arg && index[arg] && arg !== 'root') {
      state.path = pathTo(arg);
      setMode('guided');
    } else if (arg === '' || arg == null) {
      setMode(state.mode);
    } else {
      state.path = [];
      setMode('guided');
    }
    syncHash();
  }

  function init() {
    els.graph = document.getElementById('graph');
    els.edges = document.getElementById('graph-edges');
    els.cols = document.getElementById('graph-cols');
    els.scroller = document.getElementById('graph-scroller');
    els.crumbs = document.getElementById('tree-crumbs');
    els.reset = document.getElementById('tree-reset');
    els.result = document.getElementById('tree-result');
    els.guided = document.getElementById('tree-guided');
    els.checklist = document.getElementById('tree-checklist');
    els.groups = document.getElementById('checklist-groups');
    els.clResults = document.getElementById('checklist-results');
    els.modeBtns = Array.prototype.slice.call(document.querySelectorAll('[data-mode]'));

    els.cols.addEventListener('click', function (e) {
      var b = e.target.closest('button.g-node');
      if (!b) return;
      if (b.dataset.node === 'root') {
        state.path = [];
        syncHash();
        renderGuided('root');
        return;
      }
      choose(b.dataset.node, Number(b.dataset.col));
    });

    els.crumbs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-crumb]');
      if (!b) return;
      state.path = state.path.slice(0, Number(b.dataset.crumb));
      syncHash();
      renderGuided();
    });

    els.reset.addEventListener('click', function () {
      state.path = [];
      syncHash();
      renderGuided();
    });

    els.result.addEventListener('click', function (e) {
      var b = e.target.closest('[data-copy]');
      if (!b) return;
      var p = DP.getPattern(b.dataset.copy);
      u.copyTemplate(p, DP.catalog.preferredLang(), b);
    });

    els.modeBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        setMode(b.dataset.mode);
        syncHash();
      });
    });
    var modeList = els.modeBtns.length ? els.modeBtns[0].parentNode : null;
    if (modeList) modeList.addEventListener('keydown', DP.catalog.onTablistKey);

    els.groups.addEventListener('change', function (e) {
      var cb = e.target;
      if (cb.type !== 'checkbox') return;
      var i = state.checked.indexOf(cb.value);
      if (cb.checked && i === -1) state.checked.push(cb.value);
      if (!cb.checked && i !== -1) state.checked.splice(i, 1);
      u.save('dp-checked', state.checked);
      renderChecklistResults();
    });

    els.clResults.addEventListener('click', function (e) {
      if (!e.target.closest('[data-action="clear-checks"]')) return;
      state.checked = [];
      u.save('dp-checked', state.checked);
      renderChecklist();
    });

    if (window.ResizeObserver) new ResizeObserver(queueDraw).observe(els.graph);
    window.addEventListener('resize', queueDraw);
  }

  DP.tree = { init: init, show: show, redraw: queueDraw };
})(window.DP);
