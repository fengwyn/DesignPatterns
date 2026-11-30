DP.registerPattern({
  id: 'template-method',
  name: 'Template Method',
  category: 'behavioral',
  aka: [],
  intent: 'Define the skeleton of an algorithm in an operation, deferring some steps to subclasses. Template Method lets subclasses redefine certain steps without changing the algorithm\'s structure.',
  problem: 'Several variants share the same overall procedure (init, acquire, process, report; or unlock, erase, write, verify, lock) but differ in a few steps. Copy-pasting the procedure means that bug fixes and ordering rules slowly drift apart.',
  solution: 'Put the invariant sequence in a non-virtual base-class method that calls protected "primitive operations" for the steps that must vary and optional "hooks" with default behavior. Subclasses override only those steps; the order stays in one place.',
  applicability: [
    'You want to implement the invariant parts of an algorithm once and leave the variable parts to subclasses.',
    'Common behavior among subclasses should be factored out to avoid duplication.',
    'You want to control which points subclasses may extend.'
  ],
  participants: [
    ['AbstractClass', 'Defines the template method and the primitive operations it calls.'],
    ['ConcreteClass', 'Implements the primitive operations for one variant.']
  ],
  pros: [
    'Code reuse with an enforced order of steps.',
    'Clear extension points (the "Hollywood principle": don\'t call us, we\'ll call you).'
  ],
  cons: [
    'Inheritance-based, so less flexible than Strategy.',
    'The fixed skeleton can become limiting.',
    'Many hooks make the flow hard to follow.'
  ],
  related: ['factory-method', 'strategy'],
  keywords: ['skeleton', 'hook', 'base class', 'sequence', 'init', 'procedure', 'crtp', 'framework'],
  embedded: {
    useCases: [
      {
        title: 'Driver initialization',
        text: 'A base `Driver::init()` always runs reset, clock enable, pin setup, device-specific configuration and self-test in that order; each driver fills in the specific steps.'
      },
      {
        title: 'Firmware update flow',
        text: 'Erase, write blocks, verify and mark valid is fixed, while the storage medium (internal flash, external SPI flash, SD card) supplies the primitive operations.'
      },
      {
        title: 'Periodic tasks',
        text: 'A base `Task::run()` handles timing, the watchdog kick and error accounting around a `doWork()` step that each task implements.'
      }
    ],
    notes: [
      'Keep the template method non-virtual so subclasses cannot reorder a safety-critical sequence.',
      'The CRTP form (`Base<Derived>`) resolves the steps at compile time, with no virtual calls.'
    ]
  },
  cStyle: 'In C, the template method is a function that calls its steps through an ops struct, where a NULL entry means "skip this hook" or "use the default".',
  templates: {
    cpp: String.raw`
// Template Method - generic template (C++17)
#include <cstdint>

// ---- Abstract class: fixed skeleton, variable steps ----
class AbstractProcedure {
public:
    virtual ~AbstractProcedure() = default;

    // The template method. Non-virtual, so subclasses cannot change the order.
    bool run() {
        if (!prepare()) return false;              // primitive operation
        for (std::uint8_t attempt = 0; attempt < maxAttempts(); ++attempt) {
            if (execute()) {                       // primitive operation
                onSuccess();                       // hook
                cleanup();
                return true;
            }
        }
        onFailure();                               // hook
        cleanup();
        return false;
    }

protected:
    // Primitive operations: every subclass must provide them
    virtual bool prepare() = 0;
    virtual bool execute() = 0;
    virtual void cleanup() = 0;

    // Hooks: sensible defaults, optionally overridden
    virtual std::uint8_t maxAttempts() const { return 1; }
    virtual void onSuccess() {}
    virtual void onFailure() {}
};

// ---- Concrete class: fills in the steps ----
class ConcreteProcedure final : public AbstractProcedure {
protected:
    bool prepare() override { /* power on, configure */ return true; }
    bool execute() override { /* transfer or measure */ return ++calls_ >= 2; }
    void cleanup() override { /* power off */ }
    std::uint8_t maxAttempts() const override { return 3; }
private:
    std::uint8_t calls_ = 0;
};

// ---- Variant: compile-time template method (CRTP, no virtual calls) ----
template <typename Derived>
class StaticProcedure {
public:
    bool run() {
        auto& self = static_cast<Derived&>(*this);
        if (!self.prepare()) return false;
        bool ok = self.execute();
        self.cleanup();
        return ok;
    }
};

class FastProcedure : public StaticProcedure<FastProcedure> {
public:
    bool prepare() { return true; }
    bool execute() { return true; }
    void cleanup() {}
};

// ---- Example usage ----
void exampleUsage() {
    ConcreteProcedure procedure;
    (void)procedure.run();          // prepare, execute (with retries), cleanup

    FastProcedure fast;
    (void)fast.run();
}
`,
    c: String.raw`
/* Template Method in C: a fixed sequence that calls its steps through an ops struct */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    bool (*prepare)(void *ctx);           /* required */
    bool (*execute)(void *ctx);           /* required */
    void (*cleanup)(void *ctx);           /* required */
    void (*on_failure)(void *ctx);        /* optional hook, may be NULL */
    uint8_t max_attempts;                 /* 0 means 1 */
} procedure_ops_t;

/* ---- The template method: the order lives here, once ---- */
bool procedure_run(const procedure_ops_t *ops, void *ctx)
{
    uint8_t attempts = ops->max_attempts ? ops->max_attempts : 1u;
    bool ok = false;

    if (!ops->prepare(ctx)) {
        return false;
    }
    while (!ok && attempts > 0u) {
        ok = ops->execute(ctx);
        attempts--;
    }
    if (!ok && ops->on_failure != NULL) {
        ops->on_failure(ctx);
    }
    ops->cleanup(ctx);
    return ok;
}

/* ---- A concrete variant fills in the steps ---- */
static bool flash_prepare(void *ctx) { (void)ctx; /* unlock, erase */ return true; }
static bool flash_execute(void *ctx) { (void)ctx; /* write and verify */ return true; }
static void flash_cleanup(void *ctx) { (void)ctx; /* lock */ }

const procedure_ops_t flash_update_ops = {
    flash_prepare, flash_execute, flash_cleanup, NULL, 3u
};

void example_usage(void)
{
    (void)procedure_run(&flash_update_ops, NULL);
}
`,
    python: String.raw`
# Template Method in Python: the base class fixes the skeleton; subclasses fill in the steps
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import final


# ---- Abstract class: fixed skeleton, variable steps ----
class AbstractProcedure(ABC):
    @final                                  # type checkers flag any override
    def run(self) -> bool:
        """The template method."""
        if not self.prepare():              # primitive operation
            return False
        try:
            for _ in range(self.max_attempts()):
                if self.execute():          # primitive operation
                    self.on_success()       # hook
                    return True
            self.on_failure()               # hook
            return False
        finally:
            self.cleanup()                  # runs even if a step raises

    # Primitive operations: every subclass must provide them
    @abstractmethod
    def prepare(self) -> bool: ...

    @abstractmethod
    def execute(self) -> bool: ...

    @abstractmethod
    def cleanup(self) -> None: ...

    # Hooks: sensible defaults, optionally overridden
    def max_attempts(self) -> int:
        return 1

    def on_success(self) -> None:
        pass

    def on_failure(self) -> None:
        pass


# ---- Concrete class: fills in the steps ----
class ConcreteProcedure(AbstractProcedure):
    def __init__(self) -> None:
        self.log: list[str] = []

    def prepare(self) -> bool:
        self.log.append("prepare")          # power on, configure
        return True

    def execute(self) -> bool:
        self.log.append("execute")          # transfer or measure
        return self.log.count("execute") >= 2

    def cleanup(self) -> None:
        self.log.append("cleanup")          # power off

    def max_attempts(self) -> int:
        return 3


# ---- Example usage ----
if __name__ == "__main__":
    procedure = ConcreteProcedure()
    assert procedure.run()                  # prepare, execute (with retries), cleanup
    assert procedure.log == ["prepare", "execute", "execute", "cleanup"]
`
  }
});
