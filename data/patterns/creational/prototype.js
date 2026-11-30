DP.registerPattern({
  id: 'prototype',
  name: 'Prototype',
  category: 'creational',
  aka: [],
  intent: 'Specify the kinds of objects to create using a prototypical instance, and create new objects by copying this prototype.',
  problem: 'Objects are expensive to set up (calibration, parsed configuration, generated lookup tables), or you only hold them through a base-class pointer and do not know their concrete type, yet you need more of them.',
  solution: 'Give the base class a `clone()` operation that copies the object, including its concrete type. Keep pre-configured prototypes, optionally in a registry keyed by name or slot, and create new objects by cloning one and adjusting the copy.',
  applicability: [
    'The classes to instantiate are only known at runtime.',
    'You want to avoid a factory hierarchy that mirrors the product hierarchy.',
    'Instances can only take a few combinations of state, so copying a template instance is easier than configuring from scratch.',
    'Initialization is expensive and its result can be reused.'
  ],
  participants: [
    ['Prototype', 'Declares the interface for cloning itself.'],
    ['ConcretePrototype', 'Implements the clone operation.'],
    ['Client', 'Creates new objects by asking a prototype to clone itself.'],
    ['PrototypeRegistry (optional)', 'Stores ready-made prototypes by key.']
  ],
  pros: [
    'Products can be added and removed at runtime.',
    'Expensive initialization is done once and reused.',
    'Less subclassing than parallel factory hierarchies.'
  ],
  cons: [
    'Deep vs. shallow copy has to be decided for every pointer member.',
    'Every class in the hierarchy must implement cloning.',
    'Objects that own a unique hardware resource cannot be meaningfully copied.'
  ],
  related: ['abstract-factory', 'composite', 'decorator', 'memento'],
  keywords: ['clone', 'copy', 'defaults', 'template instance', 'factory defaults', 'calibration'],
  embedded: {
    useCases: [
      {
        title: 'Factory-default configuration',
        text: 'Keep a factory-default `DeviceConfig` in flash and clone it into RAM when the user selects "restore defaults" or adds a new channel.'
      },
      {
        title: 'Identical control loops',
        text: 'Tune one PID or motor controller, then clone it for each identical axis before applying per-axis offsets, instead of repeating the tuning code.'
      },
      {
        title: 'Message templates',
        text: 'Keep pre-built protocol frames with the headers already filled in. Clone one and fill in only the payload for each transmission.'
      }
    ],
    notes: [
      'In C++ the copy constructor is often all you need; a virtual `clone()` is only required when copying through a base pointer.',
      'Without a heap, clone into caller-provided storage or a fixed pool.',
      'Never clone an object that owns a DMA channel, pin or other unique resource without deciding who owns it afterwards.'
    ]
  },
  cStyle: 'In C, a prototype is simply a `const` struct instance and cloning is struct assignment or `memcpy` (`cfg = default_cfg;`). Watch out for pointer members, which give shallow copies.',
  templates: {
    cpp: String.raw`
// Prototype - generic template (C++17, no heap)
#include <cstddef>
#include <cstdint>
#include <new>

// ---- Prototype interface ----
class Prototype {
public:
    virtual ~Prototype() = default;
    // Clone into caller-provided storage (return std::unique_ptr instead if heap is allowed).
    virtual Prototype* cloneInto(void* storage, std::size_t size) const = 0;
    virtual void configure(std::uint32_t param) = 0;
};

// ---- Helper: implements cloneInto once for every concrete type (CRTP) ----
template <typename Derived>
class Cloneable : public Prototype {
public:
    Prototype* cloneInto(void* storage, std::size_t size) const override {
        if (size < sizeof(Derived)) return nullptr;
        return new (storage) Derived(static_cast<const Derived&>(*this));   // copy constructor
    }
};

// ---- Concrete prototype ----
class ConcretePrototype final : public Cloneable<ConcretePrototype> {
public:
    explicit ConcretePrototype(std::uint32_t gain) : gain_(gain) { expensiveSetup(); }
    void configure(std::uint32_t param) override { offset_ = param; }

private:
    void expensiveSetup() { for (auto& v : table_) v = gain_; }   // e.g. calibration
    std::uint32_t gain_;
    std::uint32_t offset_ = 0;
    std::uint32_t table_[16] = {};
};

// ---- Optional registry of ready-made prototypes ----
class PrototypeRegistry {
public:
    void add(std::size_t slot, const Prototype& p) {
        if (slot < kSlots) items_[slot] = &p;
    }
    Prototype* create(std::size_t slot, void* storage, std::size_t size) const {
        return (slot < kSlots && items_[slot]) ? items_[slot]->cloneInto(storage, size) : nullptr;
    }

private:
    static constexpr std::size_t kSlots = 4;
    const Prototype* items_[kSlots] = {};
};

// ---- Example usage ----
void exampleUsage() {
    static const ConcretePrototype tuned(42);    // configured once
    PrototypeRegistry registry;
    registry.add(0, tuned);

    alignas(ConcretePrototype) unsigned char mem[sizeof(ConcretePrototype)];
    if (Prototype* copy = registry.create(0, mem, sizeof mem)) {
        copy->configure(7);                      // adjust the clone only
        copy->~Prototype();
    }
}
`
  }
});
