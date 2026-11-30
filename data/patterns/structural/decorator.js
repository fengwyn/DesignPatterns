DP.registerPattern({
  id: 'decorator',
  name: 'Decorator',
  category: 'structural',
  aka: ['Wrapper'],
  intent: 'Attach additional responsibilities to an object dynamically. Decorators are a flexible alternative to subclassing for extending functionality.',
  problem: 'You want to add optional features such as buffering, CRC, encryption, logging or filtering to an object, in different combinations per product. A subclass per combination is impossible, and one class with every option is bloated.',
  solution: 'Wrap the object in a decorator that implements the same interface, holds a reference to the wrapped object, and adds behavior before or after forwarding each call. Decorators can be stacked in any order.',
  applicability: [
    'You want to add responsibilities to individual objects without affecting others.',
    'Responsibilities can be added or removed per configuration.',
    'Extending by subclassing would produce an explosion of subclasses.'
  ],
  participants: [
    ['Component', 'The interface shared by the core object and its decorators.'],
    ['ConcreteComponent', 'The core object being decorated.'],
    ['Decorator', 'Holds a Component and forwards to it.'],
    ['ConcreteDecorator', 'Adds behavior around the forwarded call.']
  ],
  pros: [
    'Responsibilities can be combined at runtime.',
    'Avoids feature-laden base classes.',
    'Each decorator has a single job.'
  ],
  cons: [
    'Many small objects.',
    'Stacking order matters and can be confusing.',
    'A decorated object is not identical to the object it wraps.'
  ],
  related: ['adapter', 'composite', 'strategy', 'proxy', 'chain-of-responsibility'],
  keywords: ['wrapper', 'layer', 'filter', 'pipeline', 'stream', 'crc', 'encryption', 'logging', 'instrumentation'],
  embedded: {
    useCases: [
      {
        title: 'Communication stacks',
        text: 'Wrap a raw UART `Stream` in a `FramingStream`, then a `CrcStream`, then an `EncryptedStream`, enabling each layer only on the products that need it.'
      },
      {
        title: 'Signal conditioning',
        text: 'Wrap a `Sensor` in a moving-average filter, a calibration offset or a range clamp, configured per product variant.'
      },
      {
        title: 'Bring-up instrumentation',
        text: 'A timing or trace decorator around a driver measures call latency or logs bus traffic during bring-up and is left out of release builds.'
      }
    ],
    notes: [
      'Allocate decorators statically and chain them by reference. With templates (`Filter<Calibrate<Adc>>`) the whole stack inlines to zero overhead.',
      'Each runtime layer adds a virtual call, so prefer the template form on hot paths such as ISR-rate sampling.'
    ]
  },
  cStyle: 'In C, a decorator is a struct with the same ops table as the inner object plus a pointer to that inner object. Each op does its extra work and then calls `inner->ops->fn(inner, ...)`.',
  templates: {
    cpp: String.raw`
// Decorator - generic template (C++17)
#include <cstdint>

// ---- Component interface ----
class Component {
public:
    virtual ~Component() = default;
    virtual std::int32_t operation() = 0;        // e.g. read(), write(), send()
};

// ---- Concrete component: the core object ----
class ConcreteComponent final : public Component {
public:
    std::int32_t operation() override { return 100; /* e.g. a raw ADC sample */ }
};

// ---- Base decorator: same interface, forwards to the wrapped object ----
class Decorator : public Component {
public:
    explicit Decorator(Component& inner) : inner_(inner) {}
    std::int32_t operation() override { return inner_.operation(); }
protected:
    Component& inner_;
};

// ---- Concrete decorators: add behavior around the forwarded call ----
class OffsetDecorator final : public Decorator {
public:
    OffsetDecorator(Component& inner, std::int32_t offset) : Decorator(inner), offset_(offset) {}
    std::int32_t operation() override { return Decorator::operation() + offset_; }
private:
    std::int32_t offset_;
};

class AverageDecorator final : public Decorator {
public:
    using Decorator::Decorator;
    std::int32_t operation() override {
        sum_ = sum_ - sum_ / 4 + Decorator::operation();   // running average of 4 samples
        return sum_ / 4;
    }
private:
    std::int32_t sum_ = 0;
};

// ---- Variant: compile-time decorator (no virtual calls) ----
template <typename Inner>
class StaticOffset {
public:
    StaticOffset(Inner& inner, std::int32_t offset) : inner_(inner), offset_(offset) {}
    std::int32_t operation() { return inner_.operation() + offset_; }
private:
    Inner& inner_;
    std::int32_t offset_;
};

// ---- Example usage ----
void exampleUsage() {
    ConcreteComponent core;
    OffsetDecorator calibrated(core, -3);        // stack decorators in any order
    AverageDecorator filtered(calibrated);
    std::int32_t value = filtered.operation();
    (void)value;

    StaticOffset<ConcreteComponent> fast(core, 5);
    (void)fast.operation();
}
`,
    c: String.raw`
/* Decorator in C: wrappers share the component interface and point to the object they wrap */
#include <stdint.h>

typedef struct component component_t;

struct component {
    int32_t (*read)(component_t *self);    /* the interface, e.g. read a sample */
};

/* ---- Concrete component ---- */
typedef struct {
    component_t base;                      /* first member: "inherits" the interface */
} adc_t;

static int32_t adc_read(component_t *self)
{
    (void)self;
    return 100;                            /* e.g. a raw ADC sample */
}

void adc_init(adc_t *adc)
{
    adc->base.read = adc_read;
}

/* ---- Decorator 1: adds a calibration offset ---- */
typedef struct {
    component_t base;
    component_t *inner;
    int32_t offset;
} offset_decorator_t;

static int32_t offset_read(component_t *self)
{
    offset_decorator_t *d = (offset_decorator_t *)self;
    return d->inner->read(d->inner) + d->offset;
}

void offset_init(offset_decorator_t *d, component_t *inner, int32_t offset)
{
    d->base.read = offset_read;
    d->inner = inner;
    d->offset = offset;
}

/* ---- Decorator 2: running average of 4 samples ---- */
typedef struct {
    component_t base;
    component_t *inner;
    int32_t sum;
} average_decorator_t;

static int32_t average_read(component_t *self)
{
    average_decorator_t *d = (average_decorator_t *)self;
    d->sum = d->sum - d->sum / 4 + d->inner->read(d->inner);
    return d->sum / 4;
}

void average_init(average_decorator_t *d, component_t *inner)
{
    d->base.read = average_read;
    d->inner = inner;
    d->sum = 0;
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static adc_t adc;
    static offset_decorator_t calibrated;
    static average_decorator_t filtered;
    component_t *sensor;

    adc_init(&adc);
    offset_init(&calibrated, &adc.base, -3);           /* stack decorators in any order */
    average_init(&filtered, &calibrated.base);

    sensor = &filtered.base;                           /* clients see one component_t */
    (void)sensor->read(sensor);
}
`,
    python: String.raw`
# Decorator in Python: wrapper objects with the same interface, plus @decorator for functions
from __future__ import annotations

import functools
from abc import ABC, abstractmethod
from collections import deque
from typing import Callable


# ---- Component interface ----
class Component(ABC):
    @abstractmethod
    def operation(self) -> int: ...         # e.g. read(), write(), send()


# ---- Concrete component: the core object ----
class ConcreteComponent(Component):
    def operation(self) -> int:
        return 100                          # e.g. a raw ADC sample


# ---- Base decorator: same interface, forwards to the wrapped object ----
class Decorator(Component):
    def __init__(self, inner: Component) -> None:
        self._inner = inner

    def operation(self) -> int:
        return self._inner.operation()


# ---- Concrete decorators: add behavior around the forwarded call ----
class OffsetDecorator(Decorator):
    def __init__(self, inner: Component, offset: int) -> None:
        super().__init__(inner)
        self._offset = offset

    def operation(self) -> int:
        return super().operation() + self._offset


class AverageDecorator(Decorator):
    def __init__(self, inner: Component, window: int = 4) -> None:
        super().__init__(inner)
        self._samples: deque[int] = deque(maxlen=window)    # running average

    def operation(self) -> int:
        self._samples.append(super().operation())
        return sum(self._samples) // len(self._samples)


# ---- Variant: Python's @decorator syntax applies the same idea to functions ----
def with_offset(offset: int) -> Callable[[Callable[[], int]], Callable[[], int]]:
    def wrap(read: Callable[[], int]) -> Callable[[], int]:
        @functools.wraps(read)
        def wrapped() -> int:
            return read() + offset
        return wrapped
    return wrap


@with_offset(5)
def read_raw() -> int:
    return 100


# ---- Example usage ----
if __name__ == "__main__":
    core = ConcreteComponent()
    calibrated = OffsetDecorator(core, -3)      # stack decorators in any order
    filtered = AverageDecorator(calibrated)
    assert filtered.operation() == 97

    assert read_raw() == 105
`
  }
});
