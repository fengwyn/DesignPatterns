/*
 * Registry: the shared namespace every other script writes into.
 *
 * Load order (see index.html):
 *   1. registry.js                 - this file
 *   2. data/patterns/<cat>/<id>.js - each calls DP.registerPattern({...})
 *   3. data/decision-tree.js       - sets DP.decisionTree
 *   4. assets/js/*.js              - UI
 *
 * Everything is plain <script> tags so the site works from file:// with no build step.
 */
window.DP = window.DP || {};

(function (DP) {
  'use strict';

  DP.categories = [
    {
      id: 'creational',
      name: 'Creational',
      tagline: 'Creating objects',
      summary: 'How objects get created: hide which concrete classes are instantiated, control how many exist, and make complex construction readable.'
    },
    {
      id: 'structural',
      name: 'Structural',
      tagline: 'Composing and wrapping',
      summary: 'How classes and objects are composed into larger structures: adapt interfaces, wrap objects with extra behavior, and share or organize what you build.'
    },
    {
      id: 'behavioral',
      name: 'Behavioral',
      tagline: 'Communication and state',
      summary: 'How objects communicate and divide responsibility: algorithms, events, requests, state and traversal.'
    },
    {
      id: 'embedded',
      name: 'Embedded',
      tagline: 'Firmware and real time',
      summary: 'Patterns from firmware practice that the Gang of Four book does not cover: state machines, event-driven designs, sharing data with interrupts, memory without a heap, hardware access and fault handling. Templates come in C++ and C.',
      // Template languages these patterns have; tools/check.js only requires these. Omit for all languages.
      languages: ['cpp', 'c'],
      // Optional sub-headings in the catalog list. Each pattern in the category names one with `group`.
      groups: [
        { id: 'fsm', name: 'State machines' },
        { id: 'events', name: 'Events and scheduling' },
        { id: 'concurrency', name: 'Interrupts and shared data' },
        { id: 'memory', name: 'Memory and resources' },
        { id: 'hardware', name: 'Hardware access' },
        { id: 'reliability', name: 'Reliability' }
      ]
    }
  ];

  /*
   * Template languages, in the order the switcher shows them.
   *
   * To add a language:
   *   1. Add an entry here, e.g. { id: 'rust', label: 'Rust', ext: 'rs', note: '...' }
   *   2. Add `templates.rust = String.raw\`...\`` to the patterns that have one.
   * Patterns without that key simply do not show the option. With `required: true`,
   * tools/check.js fails for any pattern that lacks a template in that language, unless the
   * pattern's category lists its own `languages` without it (Embedded: C++ and C only).
   *
   * An entry with a `generate(pattern)` function is computed from the pattern data
   * instead of being read from `pattern.templates`.
   */
  DP.languages = [
    {
      id: 'cpp',
      label: 'C++',
      ext: 'hpp',
      required: true,
      note: 'C++17. No exceptions, no RTTI and no heap allocation, so it builds with typical MCU toolchains (-fno-exceptions -fno-rtti).'
    },
    {
      id: 'c',
      label: 'C',
      ext: 'c',
      required: true,
      note: 'C99. C has no classes, so objects are structs, interfaces are tables of function pointers, and inheritance is a base struct placed first. Static storage throughout, the usual idiom in bare-metal and RTOS firmware.'
    },
    {
      id: 'python',
      label: 'Python',
      ext: 'py',
      required: true,
      note: 'Python 3.8+ with abc and type hints, for host-side tools, test benches and simulators. Run the file and its asserts check the example. MicroPython lacks abc, dataclasses, enum and typing, so use plain classes and integer constants there.'
    },
    {
      id: 'sheet',
      label: 'Use-case sheet',
      ext: 'md',
      note: 'A Markdown design note to fill in when you apply this pattern, for a design review or your project docs.',
      generate: function (p) { return DP.useCaseSheet(p); }
    }
  ];

  DP.patterns = [];

  DP.registerPattern = function (pattern) {
    DP.patterns.push(pattern);
  };

  DP.getPattern = function (id) {
    for (var i = 0; i < DP.patterns.length; i++) {
      if (DP.patterns[i].id === id) return DP.patterns[i];
    }
    return null;
  };

  DP.getCategory = function (id) {
    for (var i = 0; i < DP.categories.length; i++) {
      if (DP.categories[i].id === id) return DP.categories[i];
    }
    return null;
  };

  /* Whether a category offers templates in a language (generated languages are always offered). */
  DP.categoryHasLanguage = function (catId, langId) {
    var cat = DP.getCategory(catId);
    var lang = DP.languages.filter(function (l) { return l.id === langId; })[0];
    if (!cat || !lang) return false;
    return !!lang.generate || !cat.languages || cat.languages.indexOf(langId) !== -1;
  };

  /* Templates available for a pattern, as [{ lang, code }] in switcher order. */
  DP.templatesFor = function (p) {
    var out = [];
    DP.languages.forEach(function (lang) {
      var code = lang.generate ? lang.generate(p) : (p.templates && p.templates[lang.id]);
      if (code) out.push({ lang: lang, code: tidy(code) });
    });
    return out;
  };

  function tidy(code) {
    // String.raw`...` blocks start with a newline after the backtick; drop it.
    return code.replace(/^\s*\n/, '').replace(/\s+$/, '') + '\n';
  }

  /* Plain text without `inline code` backticks, for generated Markdown and search. */
  function plain(s) { return String(s || '').replace(/`/g, ''); }

  DP.useCaseSheet = function (p) {
    var cat = DP.getCategory(p.category);
    var lines = [];
    lines.push('# Pattern application: ' + p.name);
    lines.push('');
    lines.push('- **Pattern:** ' + p.name + ' (' + (cat ? cat.name : p.category) + ')');
    lines.push('- **Intent:** ' + plain(p.intent));
    lines.push('- **Module / component:** <!-- where this lives in the codebase -->');
    lines.push('- **Author / date:** ');
    lines.push('');
    lines.push('## Context');
    lines.push('<!-- Target MCU or platform, RTOS or bare metal, which task or ISR context this code runs in. -->');
    lines.push('');
    lines.push('## Problem');
    lines.push('<!-- What is hard today? Which of these apply? -->');
    (p.applicability || []).forEach(function (a) { lines.push('- [ ] ' + plain(a)); });
    lines.push('');
    lines.push('## Participants in this design');
    lines.push('| Pattern role | Our class / module | Notes |');
    lines.push('|---|---|---|');
    (p.participants || []).forEach(function (part) { lines.push('| ' + part[0] + ' |  |  |'); });
    lines.push('');
    lines.push('## Embedded constraints');
    lines.push('- **Memory:** <!-- static vs heap, RAM and flash budget, where objects live -->');
    lines.push('- **Timing:** <!-- worst-case latency, call rate, ISR vs task context -->');
    lines.push('- **Concurrency:** <!-- shared state, locks, critical sections, RTOS primitives -->');
    lines.push('- **Testability:** <!-- what can be faked or run off-target -->');
    lines.push('');
    lines.push('## Consequences we accept');
    (p.pros || []).forEach(function (x) { lines.push('- [ ] Benefit: ' + plain(x)); });
    (p.cons || []).forEach(function (x) { lines.push('- [ ] Cost: ' + plain(x)); });
    lines.push('');
    lines.push('## Alternatives considered');
    (p.related || []).forEach(function (id) {
      var r = DP.getPattern(id);
      if (r) lines.push('- ' + r.name + ': <!-- why not? -->');
    });
    lines.push('');
    lines.push('## Decision');
    lines.push('<!-- Chosen approach and the reason, in one or two sentences. -->');
    return lines.join('\n');
  };
})(window.DP);
