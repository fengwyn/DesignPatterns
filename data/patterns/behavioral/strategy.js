DP.registerPattern({
  id: 'strategy',
  name: 'Strategy',
  category: 'behavioral',
  aka: ['Policy'],
  intent: 'Define a family of algorithms, encapsulate each one, and make them interchangeable. Strategy lets the algorithm vary independently from the clients that use it.',
  problem: 'A module needs one of several algorithms (filters, compression, retry and back-off, scheduling, control laws), and the choice depends on the product variant, configuration or runtime conditions. Embedding all of them behind `if/else` makes the module big and hard to test.',
  solution: 'Define a strategy interface and implement each algorithm as a concrete strategy. The context holds a reference to one strategy and delegates the algorithm to it. Swap the strategy at configuration time or at runtime.',
  applicability: [
    'Many related classes differ only in their behavior.',
    'You need different variants of an algorithm.',
    'An algorithm uses data that clients should not know about.',
    'A class has many conditional branches that select a behavior.'
  ],
  participants: [
    ['Strategy', 'Interface common to all supported algorithms.'],
    ['ConcreteStrategy', 'Implements one algorithm.'],
    ['Context', 'Is configured with a strategy and delegates to it.']
  ],
  pros: [
    'Algorithms are interchangeable and tested in isolation.',
    'Removes conditional logic from the context.',
    'New algorithms need no change to the context.'
  ],
  cons: [
    'Clients must know enough to choose a strategy.',
    'More objects.',
    'One interface has to suit every algorithm, even ones that need less data.'
  ],
  related: ['state', 'template-method', 'decorator', 'flyweight', 'bridge'],
  keywords: ['policy', 'algorithm', 'filter', 'interchangeable', 'pluggable', 'function pointer', 'control law', 'crc', 'compression', 'dependency injection'],
  embedded: {
    useCases: [
      {
        title: 'Signal filtering',
        text: 'Choose a moving-average, median or IIR low-pass filter per sensor type, all behind the same `Filter` interface.'
      },
      {
        title: 'Control and power policies',
        text: 'Switch between PID tuning sets, or between performance, balanced and eco power policies, depending on the battery level.'
      },
      {
        title: 'Communication policies',
        text: 'Use different retry and back-off rules, checksums (CRC-16 or CRC-32) or compression per link, selected from configuration.'
      }
    ],
    notes: [
      'If the strategy is fixed per build, make it a template parameter (policy-based design) for zero overhead and full inlining.',
      'A plain function pointer is a lightweight strategy when the algorithm has no state.'
    ]
  },
  cStyle: 'In C, a strategy is a function pointer (or a pointer to a small ops struct when the algorithm needs state) stored in the context, for example `int32_t (*filter)(void *state, int32_t sample)`.',
  templates: {
    cpp: String.raw`
// Strategy - generic template (C++17)
#include <cstdint>

// ---- Strategy interface ----
class Strategy {
public:
    virtual ~Strategy() = default;
    virtual std::int32_t apply(std::int32_t input) = 0;
};

// ---- Concrete strategies ----
class PassThrough final : public Strategy {
public:
    std::int32_t apply(std::int32_t x) override { return x; }
};

class LowPass final : public Strategy {             // simple IIR: y += (x - y) / 8
public:
    std::int32_t apply(std::int32_t x) override { y_ += (x - y_) / 8; return y_; }
private:
    std::int32_t y_ = 0;
};

class Clamp final : public Strategy {
public:
    Clamp(std::int32_t lo, std::int32_t hi) : lo_(lo), hi_(hi) {}
    std::int32_t apply(std::int32_t x) override { return x < lo_ ? lo_ : (x > hi_ ? hi_ : x); }
private:
    std::int32_t lo_;
    std::int32_t hi_;
};

// ---- Context: uses whichever strategy it is given ----
class Context {
public:
    explicit Context(Strategy& s) : strategy_(&s) {}
    void setStrategy(Strategy& s) { strategy_ = &s; }           // swap at runtime
    std::int32_t process(std::int32_t sample) { return strategy_->apply(sample); }
private:
    Strategy* strategy_;
};

// ---- Variant: compile-time strategy (policy-based, inlined, no vtable lookup) ----
template <typename Policy>
class StaticContext {
public:
    std::int32_t process(std::int32_t sample) { return policy_.apply(sample); }
private:
    Policy policy_;
};

// ---- Example usage ----
void exampleUsage() {
    static LowPass smooth;
    static Clamp limit(0, 4095);

    Context channel(smooth);
    (void)channel.process(1000);
    channel.setStrategy(limit);          // e.g. after a configuration change
    (void)channel.process(5000);         // -> 4095

    StaticContext<LowPass> fast;
    (void)fast.process(1000);
}
`,
    c: String.raw`
/* Strategy in C: a function pointer, plus optional state, chosen at runtime */
#include <stddef.h>
#include <stdint.h>

typedef int32_t (*strategy_fn)(void *state, int32_t input);

/* ---- Concrete strategies ---- */
static int32_t pass_through(void *state, int32_t x)
{
    (void)state;
    return x;
}

typedef struct { int32_t y; } lowpass_state_t;

static int32_t low_pass(void *state, int32_t x)
{
    lowpass_state_t *s = (lowpass_state_t *)state;
    s->y += (x - s->y) / 8;
    return s->y;
}

/* ---- Context ---- */
typedef struct {
    strategy_fn apply;
    void *state;
} channel_t;

void channel_set_strategy(channel_t *ch, strategy_fn fn, void *state)
{
    ch->apply = fn;
    ch->state = state;
}

int32_t channel_process(channel_t *ch, int32_t sample)
{
    return ch->apply(ch->state, sample);
}

void example_usage(void)
{
    static lowpass_state_t lp;
    channel_t ch;

    channel_set_strategy(&ch, pass_through, NULL);
    (void)channel_process(&ch, 1000);

    channel_set_strategy(&ch, low_pass, &lp);       /* swap the algorithm */
    (void)channel_process(&ch, 1000);
}
`,
    python: String.raw`
# Strategy in Python: interchangeable strategy objects, or simply any callable
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Callable


# ---- Strategy interface ----
class Strategy(ABC):
    @abstractmethod
    def apply(self, x: int) -> int: ...


# ---- Concrete strategies ----
class PassThrough(Strategy):
    def apply(self, x: int) -> int:
        return x


class LowPass(Strategy):                    # simple IIR: y += (x - y) / 8
    def __init__(self) -> None:
        self._y = 0

    def apply(self, x: int) -> int:
        self._y += int((x - self._y) / 8)   # truncates toward zero, like the firmware's C
        return self._y


class Clamp(Strategy):
    def __init__(self, lo: int, hi: int) -> None:
        self._lo = lo
        self._hi = hi

    def apply(self, x: int) -> int:
        return min(max(x, self._lo), self._hi)


# ---- Context: uses whichever strategy it is given ----
class Context:
    def __init__(self, strategy: Strategy) -> None:
        self._strategy = strategy

    def set_strategy(self, strategy: Strategy) -> None:     # swap at runtime
        self._strategy = strategy

    def process(self, sample: int) -> int:
        return self._strategy.apply(sample)


# ---- Variant: functions are first-class, so a strategy can be any callable ----
class FunctionContext:
    def __init__(self, strategy: Callable[[int], int]) -> None:
        self.strategy = strategy

    def process(self, sample: int) -> int:
        return self.strategy(sample)


# ---- Example usage ----
if __name__ == "__main__":
    channel = Context(LowPass())
    assert channel.process(1000) == 125
    channel.set_strategy(Clamp(0, 4095))    # e.g. after a configuration change
    assert channel.process(5000) == 4095

    scaled = FunctionContext(lambda x: x * 3300 // 4095)     # e.g. ADC counts to millivolts
    assert scaled.process(4095) == 3300
`
  }
});
