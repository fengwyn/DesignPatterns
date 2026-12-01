#!/usr/bin/env node
/*
 * Consistency checks for the catalog data, and an optional build check of every template.
 *
 *   node tools/check.js            # data checks only
 *   node tools/check.js --compile  # also compile each C++ / C template and run each Python one
 *
 * --compile needs g++ and gcc (Clang is used too when installed) and python3. Set PYTHON to
 * pick the interpreter, e.g. PYTHON=python3.8. If vermin is on PATH, it also confirms that
 * the Python templates need nothing newer than 3.8.
 *
 * It loads the same <script> files as index.html, in the same order, inside a sandbox.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)]
  .map((m) => m[1])
  .filter((src) => src.startsWith('assets/js/registry') || src.startsWith('data/'));

const sandbox = { window: {} };
sandbox.DP = undefined;
vm.createContext(sandbox);
for (const src of scripts) {
  const code = fs.readFileSync(path.join(root, src), 'utf8');
  vm.runInContext(code, sandbox, { filename: src });
  if (!sandbox.DP) sandbox.DP = sandbox.window.DP;
}
const DP = sandbox.window.DP;

const errors = [];
const fail = (msg) => errors.push(msg);

// ---- Pattern data ----
const ids = new Set();
const counts = {};
for (const p of DP.patterns) {
  if (ids.has(p.id)) fail(`duplicate pattern id: ${p.id}`);
  ids.add(p.id);
  counts[p.category] = (counts[p.category] || 0) + 1;
  for (const field of ['name', 'category', 'intent', 'problem', 'solution', 'cStyle']) {
    if (!p[field]) fail(`${p.id}: missing ${field}`);
  }
  for (const field of ['applicability', 'participants', 'pros', 'cons', 'related']) {
    if (!Array.isArray(p[field]) || p[field].length === 0) fail(`${p.id}: ${field} must be a non-empty array`);
  }
  const cat = DP.getCategory(p.category);
  if (!cat) fail(`${p.id}: unknown category ${p.category}`);
  if (!p.embedded || !p.embedded.useCases || p.embedded.useCases.length < 3) fail(`${p.id}: needs 3 embedded use cases`);
  // A category may limit its template languages (Embedded: C++ and C only).
  for (const lang of DP.languages.filter((l) => l.required && DP.categoryHasLanguage(p.category, l.id))) {
    if (!p.templates || !p.templates[lang.id]) fail(`${p.id}: missing ${lang.label} template`);
  }
  for (const lang of Object.keys(p.templates || {})) {
    if (!DP.languages.some((l) => l.id === lang)) fail(`${p.id}: template for unregistered language "${lang}"`);
    else if (cat && !DP.categoryHasLanguage(p.category, lang)) fail(`${p.id}: ${cat.name} patterns do not offer ${lang} templates`);
  }
  if (cat && cat.groups) {
    if (!cat.groups.some((g) => g.id === p.group)) fail(`${p.id}: group "${p.group}" is not one of the ${cat.name} groups`);
  } else if (p.group) {
    fail(`${p.id}: has a group, but ${p.category} defines no groups`);
  }
}
for (const p of DP.patterns) {
  for (const r of p.related) if (!ids.has(r)) fail(`${p.id}: related pattern "${r}" does not exist`);
}
const expected = { creational: 5, structural: 7, behavioral: 11, embedded: 21 };
for (const [cat, n] of Object.entries(expected)) {
  if (counts[cat] !== n) fail(`expected ${n} ${cat} patterns, found ${counts[cat] || 0}`);
}

// ---- Decision tree ----
const nodeIds = new Set();
const suggested = new Set();
(function walk(node, depth) {
  if (nodeIds.has(node.id)) fail(`duplicate tree node id: ${node.id}`);
  nodeIds.add(node.id);
  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
  if (hasChildren === !!node.result) fail(`tree node ${node.id}: needs exactly one of children or result`);
  if (hasChildren) {
    if (!node.question) fail(`tree node ${node.id}: has children but no question`);
    node.children.forEach((c) => walk(c, depth + 1));
  } else {
    const r = node.result;
    if (!r.why) fail(`tree leaf ${node.id}: missing why`);
    for (const id of [...(r.patterns || []), ...(r.also || [])]) {
      if (!ids.has(id)) fail(`tree leaf ${node.id}: unknown pattern "${id}"`);
      suggested.add(id);
    }
    if (!r.patterns || r.patterns.length === 0) fail(`tree leaf ${node.id}: no primary pattern`);
  }
})(DP.decisionTree, 0);
if (nodeIds.has('checklist')) fail('tree node id "checklist" is reserved for the URL');
for (const id of ids) {
  const primary = [];
  (function walk(n) { if (n.result && n.result.patterns.includes(id)) primary.push(n.id); (n.children || []).forEach(walk); })(DP.decisionTree);
  if (primary.length === 0) fail(`pattern ${id} is never a primary suggestion in the decision tree`);
}

console.log(`patterns: ${DP.patterns.length} (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`);
console.log(`decision tree: ${nodeIds.size} nodes`);

// ---- Compile templates ----
if (process.argv.includes('--compile')) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-templates-'));
  const has = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } };
  const python = process.env.PYTHON || 'python3';
  if (!has(python)) fail(`need ${python} on PATH for --compile (or set PYTHON)`);
  // GCC is required; Clang is used as well when it is installed.
  const compilers = { cpp: ['g++', 'clang++'].filter(has), c: ['gcc', 'clang'].filter(has) };
  if (!compilers.cpp.length || !compilers.c.length) fail('need g++ and gcc (or clang) on PATH for --compile');
  console.log(`compilers: ${[...compilers.cpp, ...compilers.c].join(', ')}`);
  let compiled = 0;
  let ran = 0;
  const pyFiles = [];
  for (const p of DP.patterns) {
    for (const { lang, code } of DP.templatesFor(p)) {
      if (lang.id === 'python') {
        // Running a template executes its example, whose asserts check the behavior.
        const file = path.join(dir, `${p.id}.py`);
        fs.writeFileSync(file, code);
        pyFiles.push(file);
        try {
          execFileSync(python, ['-I', '-W', 'error', file], { stdio: 'pipe' });
          ran++;
        } catch (e) {
          fail(`${p.id} (Python) fails:\n${e.stderr ? e.stderr.toString() : e.message}`);
        }
        continue;
      }
      if (lang.id !== 'cpp' && lang.id !== 'c') continue;
      const file = path.join(dir, `${p.id}.${lang.id === 'cpp' ? 'cpp' : 'c'}`);
      fs.writeFileSync(file, code);
      const flags = lang.id === 'cpp' ? ['-std=c++17', '-fno-exceptions', '-fno-rtti'] : ['-std=c99'];
      for (const cc of compilers[lang.id]) {
        try {
          execFileSync(cc, [...flags, '-Wall', '-Wextra', '-Wpedantic', '-Werror', '-c', file, '-o', file + '.o'], { stdio: 'pipe' });
          compiled++;
        } catch (e) {
          fail(`${p.id} (${lang.label}, ${cc}) does not compile:\n${e.stderr ? e.stderr.toString() : e.message}`);
        }
      }
    }
  }
  console.log(`templates compiled: ${compiled}`);
  if (pyFiles.length) {
    const version = execFileSync(python, ['--version']).toString().trim();
    console.log(`python templates run: ${ran} (${version})`);
    if (has('vermin')) {
      try {
        execFileSync('vermin', ['-t=3.8-', '--violations', '--no-tips', '-q', ...pyFiles], { stdio: 'pipe' });
        console.log('vermin: every Python template runs on 3.8');
      } catch (e) {
        fail(`vermin found Python templates that need a version newer than 3.8:\n${e.stdout ? e.stdout.toString() : e.message}`);
      }
    } else {
      console.log('vermin: not installed, skipping the Python 3.8 compatibility check');
    }
  }
}

if (errors.length) {
  console.error(`\n${errors.length} problem(s):\n- ` + errors.join('\n- '));
  process.exit(1);
}
console.log('OK');
