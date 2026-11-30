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
`
  }
});
