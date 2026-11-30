DP.registerPattern({
  id: 'composite',
  name: 'Composite',
  category: 'structural',
  aka: [],
  intent: 'Compose objects into tree structures to represent part-whole hierarchies, and let clients treat individual objects and compositions uniformly.',
  problem: 'Your data is naturally a tree: menus with submenus, a screen of panels containing widgets, a system of subsystems that each contain devices. Client code fills up with `if (isGroup) ... else ...` branches.',
  solution: 'Define one Component interface shared by leaves and composites. A composite stores children and implements each operation by delegating to them, often combining their results. Clients call the same operation on a single item or on a whole subtree.',
  applicability: [
    'You want to represent part-whole hierarchies of objects.',
    'Clients should ignore the difference between single objects and groups.',
    'Operations naturally recurse over a tree, such as render, power down or self-test.'
  ],
  participants: [
    ['Component', 'Common interface for leaves and composites.'],
    ['Leaf', 'An object with no children.'],
    ['Composite', 'Stores children and delegates to them.'],
    ['Client', 'Uses the Component interface only.']
  ],
  pros: [
    'Clients treat leaves and groups the same way.',
    'New component types are easy to add.',
    'Recursive structures become natural to express.'
  ],
  cons: [
    'It is harder to restrict which children a composite may hold.',
    'Putting child management in the common interface trades safety for transparency.'
  ],
  related: ['decorator', 'iterator', 'visitor', 'chain-of-responsibility', 'flyweight'],
  keywords: ['tree', 'hierarchy', 'part whole', 'menu', 'submenu', 'group', 'nested', 'widget'],
  embedded: {
    useCases: [
      {
        title: 'Menus on small displays',
        text: 'A `MenuItem` is either an action (leaf) or a submenu (composite). Navigation and rendering code never needs to know which.'
      },
      {
        title: 'Power and health management',
        text: 'Calling `powerDown()` or `selfTest()` on a subsystem propagates to all of its devices and combines the results.'
      },
      {
        title: 'Sensor groups',
        text: 'A "sensor array" composite averages or fuses readings from child sensors behind the same `Sensor` interface as a single sensor.'
      }
    ],
    notes: [
      'Use fixed-capacity child arrays, or intrusive `firstChild`/`nextSibling` pointers in each node, instead of `std::vector`.',
      'Whole trees can be declared as `const` data and live in flash.',
      'Watch recursion depth on small stacks; an iterative traversal may be safer.'
    ]
  },
  cStyle: 'In C, use a node struct with a type tag or ops pointer plus `first_child` and `next_sibling` pointers. Menu trees are commonly written as `static const` initializers.',
  templates: {
    cpp: String.raw`
// Composite - generic template (C++17, fixed capacity, no heap)
#include <array>
#include <cstddef>
#include <cstdint>

// ---- Component: common interface for leaves and groups ----
class Component {
public:
    virtual ~Component() = default;
    virtual std::uint32_t operation() = 0;            // e.g. selfTest(), powerUsage(), render()
    virtual bool add(Component&) { return false; }    // leaves refuse children
};

// ---- Leaf ----
class Leaf final : public Component {
public:
    explicit Leaf(std::uint32_t value) : value_(value) {}
    std::uint32_t operation() override { return value_; }
private:
    std::uint32_t value_;
};

// ---- Composite: delegates to its children and combines the results ----
template <std::size_t Capacity>
class Composite final : public Component {
public:
    bool add(Component& child) override {
        if (count_ >= Capacity) return false;
        children_[count_++] = &child;
        return true;
    }

    std::uint32_t operation() override {
        std::uint32_t total = 0;
        for (std::size_t i = 0; i < count_; ++i) total += children_[i]->operation();
        return total;
    }

private:
    std::array<Component*, Capacity> children_{};
    std::size_t count_ = 0;
};

// ---- Example usage ----
void exampleUsage() {
    Leaf a(1), b(2), c(3);
    Composite<4> group;
    Composite<4> root;

    group.add(b);
    group.add(c);
    root.add(a);
    root.add(group);                         // a group inside a group

    std::uint32_t total = root.operation();  // same call for a leaf or a whole tree: 6
    (void)total;
}
`,
    c: String.raw`
/* Composite in C: one node type for leaves and groups, linked first-child / next-sibling */
#include <stddef.h>
#include <stdint.h>

typedef struct component component_t;

struct component {
    uint32_t (*operation)(const component_t *self);   /* the "virtual" method */
    uint32_t value;                                    /* leaf data */
    component_t *first_child;                          /* NULL for leaves */
    component_t *next_sibling;
};

static uint32_t leaf_operation(const component_t *self)
{
    return self->value;
}

static uint32_t group_operation(const component_t *self)    /* delegates and combines */
{
    uint32_t total = 0u;
    for (const component_t *c = self->first_child; c != NULL; c = c->next_sibling) {
        total += c->operation(c);
    }
    return total;
}

void component_init_leaf(component_t *c, uint32_t value)
{
    c->operation = leaf_operation;
    c->value = value;
    c->first_child = NULL;
    c->next_sibling = NULL;
}

void component_init_group(component_t *c)
{
    c->operation = group_operation;
    c->value = 0u;
    c->first_child = NULL;
    c->next_sibling = NULL;
}

int component_add(component_t *group, component_t *child)
{
    component_t **slot;

    if (group->operation != group_operation) {
        return -1;                                     /* leaves refuse children */
    }
    slot = &group->first_child;
    while (*slot != NULL) {
        slot = &(*slot)->next_sibling;
    }
    *slot = child;
    child->next_sibling = NULL;
    return 0;
}

/* ---- Example usage: nodes are static, so the whole tree needs no heap ---- */
void example_usage(void)
{
    static component_t a, b, c, group, root;
    uint32_t total;

    component_init_leaf(&a, 1u);
    component_init_leaf(&b, 2u);
    component_init_leaf(&c, 3u);
    component_init_group(&group);
    component_init_group(&root);

    (void)component_add(&group, &b);
    (void)component_add(&group, &c);
    (void)component_add(&root, &a);
    (void)component_add(&root, &group);                /* a group inside a group */

    total = root.operation(&root);                     /* same call for a leaf or a tree: 6 */
    (void)total;
}
`,
    python: String.raw`
# Composite in Python: leaves and groups share one interface; groups hold a list of children
from __future__ import annotations

from abc import ABC, abstractmethod


# ---- Component: common interface for leaves and groups ----
class Component(ABC):
    @abstractmethod
    def operation(self) -> int: ...         # e.g. self_test(), power_usage(), render()

    def add(self, child: Component) -> bool:
        return False                        # leaves refuse children


# ---- Leaf ----
class Leaf(Component):
    def __init__(self, value: int) -> None:
        self._value = value

    def operation(self) -> int:
        return self._value


# ---- Composite: delegates to its children and combines the results ----
class Composite(Component):
    def __init__(self) -> None:
        self._children: list[Component] = []

    def add(self, child: Component) -> bool:
        if child is self:
            return False
        self._children.append(child)
        return True

    def operation(self) -> int:
        return sum(child.operation() for child in self._children)


# ---- Example usage ----
if __name__ == "__main__":
    a, b, c = Leaf(1), Leaf(2), Leaf(3)
    group = Composite()
    root = Composite()

    group.add(b)
    group.add(c)
    root.add(a)
    root.add(group)                         # a group inside a group

    assert root.operation() == 6            # same call for a leaf or a whole tree
    assert not a.add(b)
`
  }
});
