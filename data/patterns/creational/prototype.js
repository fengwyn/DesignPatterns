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
  cStyle: 'In C, the simplest prototype is a `const` struct instance, and cloning is struct assignment (`cfg = default_cfg;`). When clones of several types share one interface, give each type an ops table with its `size` and a `clone_into` function, as the template does. Watch out for pointer members, which give shallow copies.',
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
`,
    c: String.raw`
/* Prototype in C: a "base class" struct with a clone operation in its ops table */
#include <stddef.h>
#include <stdint.h>
#include <string.h>

typedef struct prototype prototype_t;

typedef struct {
    size_t size;                                               /* bytes a clone needs */
    void (*clone_into)(const prototype_t *self, void *storage);
    void (*configure)(prototype_t *self, uint32_t param);
} prototype_ops_t;

struct prototype {                       /* the base: first member of every concrete type */
    const prototype_ops_t *ops;
};

/* ---- Concrete prototype ---- */
typedef struct {
    prototype_t base;                    /* must be first: &obj.base == (prototype_t *)&obj */
    uint32_t gain;
    uint32_t offset;
    uint32_t table[16];                  /* e.g. calibration, expensive to compute */
} calibrated_t;

static void calibrated_clone_into(const prototype_t *self, void *storage)
{
    memcpy(storage, self, sizeof(calibrated_t));   /* no pointer members, so this is a deep copy */
}

static void calibrated_configure(prototype_t *self, uint32_t param)
{
    ((calibrated_t *)self)->offset = param;
}

static const prototype_ops_t calibrated_ops = {
    sizeof(calibrated_t), calibrated_clone_into, calibrated_configure
};

void calibrated_init(calibrated_t *c, uint32_t gain)
{
    c->base.ops = &calibrated_ops;
    c->gain = gain;
    c->offset = 0u;
    for (uint32_t i = 0u; i < 16u; ++i) {
        c->table[i] = gain * i;          /* the expensive part, done once */
    }
}

/* ---- Generic clone: copies any prototype without knowing its concrete type ---- */
prototype_t *prototype_clone(const prototype_t *p, void *storage, size_t size)
{
    if (size < p->ops->size) {
        return NULL;
    }
    p->ops->clone_into(p, storage);
    return (prototype_t *)storage;
}

/* ---- Optional registry of ready-made prototypes ---- */
#define REGISTRY_SLOTS 4u
static const prototype_t *s_registry[REGISTRY_SLOTS];

void registry_add(size_t slot, const prototype_t *p)
{
    if (slot < REGISTRY_SLOTS) {
        s_registry[slot] = p;
    }
}

prototype_t *registry_create(size_t slot, void *storage, size_t size)
{
    if (slot >= REGISTRY_SLOTS || s_registry[slot] == NULL) {
        return NULL;
    }
    return prototype_clone(s_registry[slot], storage, size);
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static calibrated_t tuned;           /* configured once */
    static calibrated_t copy;            /* storage for a clone */
    prototype_t *p;

    calibrated_init(&tuned, 42u);
    registry_add(0u, &tuned.base);

    p = registry_create(0u, &copy, sizeof copy);
    if (p != NULL) {
        p->ops->configure(p, 7u);        /* adjust the clone only */
    }
}
`,
    python: String.raw`
# Prototype in Python: copy.deepcopy clones a configured object; a registry names them
from __future__ import annotations

import copy
from abc import ABC, abstractmethod


# ---- Prototype interface ----
class Prototype(ABC):
    def clone(self) -> Prototype:
        return copy.deepcopy(self)          # override for a cheaper or custom copy

    @abstractmethod
    def configure(self, param: int) -> None: ...


# ---- Concrete prototype ----
class ConcretePrototype(Prototype):
    def __init__(self, gain: int) -> None:
        self.gain = gain
        self.offset = 0
        self.table = self._expensive_setup()        # e.g. calibration

    def _expensive_setup(self) -> list[int]:
        return [self.gain] * 16

    def configure(self, param: int) -> None:
        self.offset = param


# ---- Optional registry of ready-made prototypes ----
class PrototypeRegistry:
    def __init__(self) -> None:
        self._items: dict[str, Prototype] = {}

    def add(self, key: str, prototype: Prototype) -> None:
        self._items[key] = prototype

    def create(self, key: str) -> Prototype | None:
        item = self._items.get(key)
        return item.clone() if item else None


# ---- Example usage ----
if __name__ == "__main__":
    tuned = ConcretePrototype(42)                   # configured once
    registry = PrototypeRegistry()
    registry.add("tuned", tuned)

    clone = registry.create("tuned")
    assert isinstance(clone, ConcretePrototype)
    clone.configure(7)                              # adjust the clone only
    clone.table[0] = 0
    assert clone.offset == 7 and tuned.offset == 0
    assert tuned.table == [42] * 16                 # deep copy: the prototype is untouched
`
  }
});
