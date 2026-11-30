# Design Patterns: Descriptors and Templates

A lightweight static site that explains the 23 Gang of Four object-oriented design patterns
(Creational, Structural and Behavioral). Every pattern comes with copy-ready C++, C and Python
templates and embedded-systems use cases, and a decision tree suggests patterns for the problem
you are facing.

No build step, no dependencies, no network access needed: it is plain HTML, CSS and JavaScript.

## Run it

Open `index.html` in a browser. That's it.

If you prefer a local server (for example to test on a phone on the same network):

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

To publish it, enable GitHub Pages for the repository (Settings → Pages → deploy from the `main` branch, root folder).

## What's inside

**Catalog.** Pick a tab (Creational, Structural or Behavioral) and open any pattern. Each pattern has three sections:

- **Overview**: intent, problem, solution, when to use it, participants, trade-offs and related patterns.
- **Template**: a generic template you can copy or download, in
  - **C++** (C++17, no exceptions, no RTTI, no heap allocation, so it builds with typical MCU toolchains),
  - **C** (C99). C has no classes, so the templates mimic them: an object is a struct, an interface is a
    `const` table of function pointers, "inheritance" is a base struct placed as the first member (so a
    pointer to the derived struct converts to the base), and variants that would be subclasses become
    tagged unions. Everything uses static storage, as in bare-metal and RTOS firmware.
  - **Python** (3.8 and later, `abc` and type hints) for host-side tools, test benches and simulators.
    Each file ends with an example whose asserts check the behavior, so `python3 file.py` tests it.
    Where Python has its own idiom, it is shown as a variant: generators for Iterator, `@decorator`
    for Decorator, plain callables for Strategy and Observer, `singledispatchmethod` for Visitor.
    The Memento template packs the same 12 bytes as the C one, so a host tool can read firmware snapshots.
  - **Use-case sheet**: a Markdown design note, generated from the pattern data, to fill in when you apply the pattern.
- **Embedded use cases**: three concrete firmware scenarios, firmware considerations (memory, ISR safety, timing) and how the pattern is usually written in C.

Search (press `/`) looks through names, keywords, problems and use cases, so queries like `ISR`, `HAL` or `state machine` work.

**Find a pattern.** Two ways to get suggestions:

- **Guided tree**: answer one question per step. The tree is drawn as a graph, with your path highlighted, and ends in suggested patterns plus "also consider" alternatives. There is a whole branch that starts from firmware situations (board variants, ISR deferral, persistence, low RAM and so on).
- **Problem checklist**: tick every problem that applies and patterns are ranked by how many of them they solve.

Links are shareable: `#pattern/observer`, `#catalog/structural`, `#tree/embedded-hw-boards`, `#tree/checklist`.

## Project layout

```
index.html                    page shell; loads every script in order
assets/css/style.css          all styles (light and dark themes)
assets/js/registry.js         DP namespace, categories, template languages
assets/js/util.js             escaping, clipboard, storage helpers
assets/js/highlight.js        tiny C/C++, Python and Markdown highlighter
assets/js/catalog.js          catalog view
assets/js/tree.js             decision tree and checklist
assets/js/app.js              routing and theme toggle
data/patterns/<category>/*.js one file per pattern
data/decision-tree.js         questions, answers and suggestions
tools/check.js                data checks, template compile and run check
```

## Contributing

### Add or edit a pattern

Each pattern is one file in `data/patterns/<category>/` that calls `DP.registerPattern({...})`.
Copy an existing file as a starting point. Templates are written with ``String.raw`...` `` so
backslashes in code (like `"\n"`) are kept exactly as written. A new file also needs a `<script>` line in `index.html`.

### Add a template language

1. Add an entry to `DP.languages` in `assets/js/registry.js`, for example
   `{ id: 'rust', label: 'Rust', ext: 'rs', note: 'Rust 2021, no_std.' }`.
2. Add `templates.rust` to the patterns that have one. Patterns without it simply do not show the option.
   Add `required: true` to the entry once every pattern has one; the check then fails for a missing template.
3. Teach `DP.highlight` in `assets/js/highlight.js` the new language, or it is shown unhighlighted.

### Check your changes

```sh
node tools/check.js            # data consistency: ids, links, decision tree coverage, required languages
node tools/check.js --compile  # also compiles every C++ and C template and runs every Python template
```

The compile check builds with `-Wall -Wextra -Wpedantic -Werror` using `g++` and `gcc`, and Clang as well
when it is installed. Python templates run with `python3 -I -W error`, so their asserts and any warning
fail the check; set `PYTHON=python3.8` to try the oldest supported version. If
[vermin](https://github.com/netromdk/vermin) is on `PATH`, it also confirms that nothing needs a
Python newer than 3.8.

## Reference

Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software*, Addison-Wesley, 1994.
