DP.registerPattern({
  id: 'visitor',
  name: 'Visitor',
  category: 'behavioral',
  aka: [],
  intent: 'Represent an operation to be performed on the elements of an object structure. Visitor lets you define a new operation without changing the classes of the elements on which it operates.',
  problem: 'You have a stable set of element types (the node types in a parameter tree, the message types of a protocol) and keep adding operations over them: serialize, validate, print, compute size. Adding each operation to every class scatters unrelated code and keeps changing stable classes.',
  solution: 'Give each element an `accept(Visitor&)` method that calls back `visitor.visit(*this)`, so the right overload runs for the element\'s concrete type (double dispatch). Each new operation is a new visitor class with one `visit` overload per element type.',
  applicability: [
    'An object structure contains classes with different interfaces, and you want operations that depend on their concrete types.',
    'Many distinct, unrelated operations must be performed on the structure.',
    'The element classes rarely change, but new operations are added often.'
  ],
  participants: [
    ['Visitor', 'Declares a visit operation for each concrete element type.'],
    ['ConcreteVisitor', 'Implements one operation across all element types.'],
    ['Element', 'Declares accept(Visitor).'],
    ['ConcreteElement', 'Implements accept by calling the matching visit.'],
    ['ObjectStructure', 'Holds the elements and lets a visitor walk them.']
  ],
  pros: [
    'New operations are easy to add.',
    'Related behavior is gathered in one visitor.',
    'A visitor can accumulate state while it walks the structure.',
    'Type-safe dispatch without RTTI or `dynamic_cast`.'
  ],
  cons: [
    'Adding a new element type means changing every visitor.',
    'Elements may need to expose more of their internals.'
  ],
  related: ['composite', 'interpreter', 'iterator'],
  keywords: ['double dispatch', 'operation', 'serialize', 'validate', 'export', 'no rtti', 'dynamic cast', 'variant', 'ast'],
  embedded: {
    useCases: [
      {
        title: 'Parameter and configuration trees',
        text: 'Separate visitors serialize parameters to flash, validate their ranges, print them on a debug console, or export them over a protocol.'
      },
      {
        title: 'Message handling without RTTI',
        text: 'A `MessageVisitor` dispatches decoded protocol messages to typed handlers, which matters when `dynamic_cast` is unavailable under `-fno-rtti`.'
      },
      {
        title: 'Diagnostics',
        text: 'A visitor walks every registered peripheral or module to collect statistics, run self-tests, or total up power consumption.'
      }
    ],
    notes: [
      'Visitor gives type-safe dispatch without RTTI, a real advantage when building with `-fno-rtti`.',
      'In C++17, `std::variant` with `std::visit` is an alternative when the set of element types is closed; check the code size on your toolchain first.'
    ]
  },
  cStyle: 'In C, elements carry a type tag, and a "visitor" is a struct of function pointers with one entry per element type. `accept` becomes a `switch` on the tag that calls the matching entry.',
  templates: {
    cpp: String.raw`
// Visitor - generic template (C++17, works with -fno-rtti)
#include <cstdint>

class ElementA;
class ElementB;

// ---- Visitor: one visit() per element type ----
class Visitor {
public:
    virtual ~Visitor() = default;
    virtual void visit(ElementA& e) = 0;
    virtual void visit(ElementB& e) = 0;
};

// ---- Element: accepts a visitor (double dispatch) ----
class Element {
public:
    virtual ~Element() = default;
    virtual void accept(Visitor& v) = 0;
};

class ElementA final : public Element {
public:
    void accept(Visitor& v) override { v.visit(*this); }
    std::uint16_t value = 10;
};

class ElementB final : public Element {
public:
    void accept(Visitor& v) override { v.visit(*this); }
    std::int32_t low = -5;
    std::int32_t high = 50;
};

// ---- Concrete visitors: each one is a new operation ----
class SizeVisitor final : public Visitor {          // e.g. bytes needed to serialize
public:
    void visit(ElementA&) override { bytes += 2; }
    void visit(ElementB&) override { bytes += 8; }
    std::uint32_t bytes = 0;
};

class ValidateVisitor final : public Visitor {      // e.g. range checks
public:
    void visit(ElementA& e) override { ok = ok && e.value <= 100; }
    void visit(ElementB& e) override { ok = ok && e.low < e.high; }
    bool ok = true;
};

// ---- Example usage: the object structure is a fixed array ----
void exampleUsage() {
    static ElementA a1, a2;
    static ElementB b1;
    Element* structure[] = {&a1, &b1, &a2};

    SizeVisitor size;
    ValidateVisitor validate;
    for (Element* e : structure) {
        e->accept(size);
        e->accept(validate);
    }
    // size.bytes == 12, validate.ok == true
}
`
  }
});
