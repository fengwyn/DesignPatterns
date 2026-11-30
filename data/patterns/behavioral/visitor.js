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
`,
    c: String.raw`
/* Visitor in C: elements carry a type tag; a visitor is a table with one function per type */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum { ELEMENT_A, ELEMENT_B } element_kind_t;

typedef struct { uint16_t value; } element_a_t;
typedef struct { int32_t low; int32_t high; } element_b_t;

typedef struct {
    element_kind_t kind;
    union {
        element_a_t a;
        element_b_t b;
    } as;
} element_t;

/* ---- Visitor: one function per element type ---- */
typedef struct visitor visitor_t;
struct visitor {
    void (*visit_a)(visitor_t *self, const element_a_t *e);
    void (*visit_b)(visitor_t *self, const element_b_t *e);
};

/* ---- accept: dispatch on the tag to the matching visit function ---- */
void element_accept(const element_t *e, visitor_t *v)
{
    switch (e->kind) {
    case ELEMENT_A: v->visit_a(v, &e->as.a); break;
    case ELEMENT_B: v->visit_b(v, &e->as.b); break;
    default:        break;
    }
}

/* ---- Concrete visitor 1: bytes needed to serialize ---- */
typedef struct {
    visitor_t base;                     /* first member: usable as a visitor_t */
    uint32_t bytes;
} size_visitor_t;

static void size_visit_a(visitor_t *self, const element_a_t *e) { (void)e; ((size_visitor_t *)self)->bytes += 2u; }
static void size_visit_b(visitor_t *self, const element_b_t *e) { (void)e; ((size_visitor_t *)self)->bytes += 8u; }

/* ---- Concrete visitor 2: range checks ---- */
typedef struct {
    visitor_t base;
    bool ok;
} validate_visitor_t;

static void validate_visit_a(visitor_t *self, const element_a_t *e)
{
    if (e->value > 100u) {
        ((validate_visitor_t *)self)->ok = false;
    }
}

static void validate_visit_b(visitor_t *self, const element_b_t *e)
{
    if (e->low >= e->high) {
        ((validate_visitor_t *)self)->ok = false;
    }
}

/* ---- Example usage: the object structure is a const array ---- */
void example_usage(void)
{
    static const element_t structure[] = {
        { ELEMENT_A, { .a = { 10u } } },
        { ELEMENT_B, { .b = { -5, 50 } } },
        { ELEMENT_A, { .a = { 20u } } },
    };
    size_visitor_t size = { { size_visit_a, size_visit_b }, 0u };
    validate_visitor_t validate = { { validate_visit_a, validate_visit_b }, true };

    for (size_t i = 0; i < sizeof structure / sizeof structure[0]; ++i) {
        element_accept(&structure[i], &size.base);
        element_accept(&structure[i], &validate.base);
    }
    /* size.bytes == 12, validate.ok == true */
}
`,
    python: String.raw`
# Visitor in Python: accept() double dispatch, or functools.singledispatchmethod
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from functools import singledispatchmethod


# ---- Element: accepts a visitor (double dispatch) ----
class Element(ABC):
    @abstractmethod
    def accept(self, visitor: Visitor) -> None: ...


@dataclass
class ElementA(Element):
    value: int = 10

    def accept(self, visitor: Visitor) -> None:
        visitor.visit_a(self)


@dataclass
class ElementB(Element):
    low: int = -5
    high: int = 50

    def accept(self, visitor: Visitor) -> None:
        visitor.visit_b(self)


# ---- Visitor: one visit method per element type ----
class Visitor(ABC):
    @abstractmethod
    def visit_a(self, element: ElementA) -> None: ...

    @abstractmethod
    def visit_b(self, element: ElementB) -> None: ...


# ---- Concrete visitors: each one is a new operation ----
class SizeVisitor(Visitor):                 # e.g. bytes needed to serialize
    def __init__(self) -> None:
        self.bytes = 0

    def visit_a(self, element: ElementA) -> None:
        self.bytes += 2

    def visit_b(self, element: ElementB) -> None:
        self.bytes += 8


class ValidateVisitor(Visitor):             # e.g. range checks
    def __init__(self) -> None:
        self.ok = True

    def visit_a(self, element: ElementA) -> None:
        self.ok = self.ok and element.value <= 100

    def visit_b(self, element: ElementB) -> None:
        self.ok = self.ok and element.low < element.high


# ---- Variant: dispatch on the argument's type; elements need no accept() ----
class Describe:
    @singledispatchmethod
    def visit(self, element: Element) -> str:
        raise NotImplementedError(type(element).__name__)

    @visit.register(ElementA)
    def _(self, element: ElementA) -> str:
        return f"A({element.value})"

    @visit.register(ElementB)
    def _(self, element: ElementB) -> str:
        return f"B({element.low}..{element.high})"


# ---- Example usage: the object structure is a list ----
if __name__ == "__main__":
    structure: list[Element] = [ElementA(10), ElementB(-5, 50), ElementA(20)]

    size, validate = SizeVisitor(), ValidateVisitor()
    for element in structure:
        element.accept(size)
        element.accept(validate)
    assert size.bytes == 12 and validate.ok

    describe = Describe()
    assert [describe.visit(e) for e in structure] == ["A(10)", "B(-5..50)", "A(20)"]
`
  }
});
