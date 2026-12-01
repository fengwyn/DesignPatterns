DP.registerPattern({
  id: 'critical-section',
  name: 'Critical section (scoped lock)',
  category: 'embedded',
  group: 'concurrency',
  aka: ['Scoped lock', 'Interrupt lock', 'RAII lock guard'],
  intent: 'Protect a short sequence that touches shared data by masking interrupts or taking a lock on entry and always restoring the previous state on exit, tied to a scope so the exit cannot be forgotten.',
  problem: 'An ISR updates a 64-bit tick counter or a statistics struct while a task reads it, and the task sometimes sees half an update. Code that disables interrupts with a bare `__disable_irq()` / `__enable_irq()` pair re-enables them too early when nested, and an early `return` leaves them disabled for good.',
  solution: 'Wrap the lock in an object (C++) or a pair of macros (C). On entry it saves the current interrupt mask and disables interrupts (or takes an RTOS mutex); on exit it restores exactly the saved state, so nested sections work. In C++ the destructor runs on every path out of the scope. Keep the section as short as possible: copy data in or out, then work on the copy outside.',
  applicability: [
    'Data is shared between an ISR and a task, or between tasks, and is not naturally atomic.',
    'Several related variables must be read or updated together as a consistent snapshot.',
    'The protected code is short and bounded (a few microseconds at most).',
    'Sections may nest, or functions may be called both with and without the lock held.'
  ],
  participants: [
    ['Lock', 'What gets taken: the interrupt mask, a priority mask (BASEPRI) or an RTOS mutex.'],
    ['Scoped guard', 'Object or macro pair that takes the lock and restores the saved state on exit.'],
    ['Shared data', 'Variables accessed by more than one context.'],
    ['Guarded wrapper', 'Optional: a type that only lets callers reach the data through the guard.']
  ],
  pros: [
    'The exit cannot be forgotten: the destructor runs on every return path.',
    'Saving and restoring the previous mask makes nesting safe.',
    'Simple and fast: masking interrupts costs a few cycles on Cortex-M.',
    'A guarded wrapper makes unprotected access a compile error.'
  ],
  cons: [
    'Masking interrupts adds latency to every interrupt; long sections break real-time guarantees.',
    'Only protects against code on the same core; multicore needs a spinlock or hardware semaphore.',
    'Mutexes cannot be taken from ISRs, and they invite priority inversion without priority inheritance.'
  ],
  related: ['ring-buffer', 'double-buffering', 'proxy', 'singleton'],
  keywords: ['critical section', 'lock', 'mutex', 'raii', 'scoped lock', 'lock guard', 'disable interrupts', 'primask', 'basepri', 'atomic', 'race condition', 'shared data', 'isr'],
  embedded: {
    useCases: [
      {
        title: 'Wide counters and timestamps',
        text: 'A 64-bit microsecond counter updated by a timer ISR is read by tasks; on a 32-bit MCU the read needs a critical section to avoid torn values.'
      },
      {
        title: 'Consistent snapshots',
        text: 'Statistics or a position estimate (several fields updated together by an ISR) are copied out under the lock and processed from the copy.'
      },
      {
        title: 'Shared buses between tasks',
        text: 'An RTOS mutex in a scoped lock serializes I2C transactions from several tasks, and every early return still releases the bus.'
      }
    ],
    notes: [
      'Save and restore the mask (`__get_PRIMASK()` then `__set_PRIMASK()`), never call `__enable_irq()` blindly: that breaks nesting and code called from ISRs.',
      'On Cortex-M3 and up, masking with BASEPRI lets high-priority interrupts (motor control, safety) keep running during the section.',
      'Measure the longest section with a cycle counter; it adds directly to worst-case interrupt latency.',
      'Use a mutex with priority inheritance for longer task-only sections, and keep interrupt masking for ISR-shared data.'
    ]
  },
  cStyle: 'C has no destructors, so the usual forms are an `ENTER` / `EXIT` macro pair around a single exit point, or a `for`-based block macro that restores on normal exit (but not on `return` or `break`). GCC and Clang also offer `__attribute__((cleanup))` to run the restore automatically.',
  templates: {
    cpp: String.raw`
// Critical section and scoped lock - generic template (C++17, RAII, no heap)
#include <cstdint>

// ---- Port: interrupt masking for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSaveAndDisable() {
    return 0;   // Cortex-M: const std::uint32_t m = __get_PRIMASK(); __disable_irq(); return m;
}
inline void irqRestore(std::uint32_t mask) { (void)mask; /* __set_PRIMASK(mask); */ }
}  // namespace port

// ---- Interrupt lock: masks interrupts for its lifetime, then restores the previous state ----
class CriticalSection {
public:
    CriticalSection() : saved_(port::irqSaveAndDisable()) {}
    ~CriticalSection() { port::irqRestore(saved_); }

    CriticalSection(const CriticalSection&) = delete;
    CriticalSection& operator=(const CriticalSection&) = delete;

private:
    std::uint32_t saved_;     // nesting works: the inner section restores "still masked"
};

// ---- Scoped lock for anything with lock() and unlock(): an RTOS mutex, a spinlock ----
template <typename Lockable>
class ScopedLock {
public:
    explicit ScopedLock(Lockable& lock) : lock_(lock) { lock_.lock(); }
    ~ScopedLock() { lock_.unlock(); }

    ScopedLock(const ScopedLock&) = delete;
    ScopedLock& operator=(const ScopedLock&) = delete;

private:
    Lockable& lock_;
};

// An RTOS mutex shaped for ScopedLock (host stub).
class Mutex {
public:
    void lock() { /* xSemaphoreTake(handle_, portMAX_DELAY); */ }
    void unlock() { /* xSemaphoreGive(handle_); */ }
};

// ---- Guarded data: only reachable with interrupts masked ----
template <typename T>
class InterruptGuarded {
public:
    template <typename Fn>
    auto with(Fn&& fn) {
        CriticalSection cs;
        return fn(value_);
    }
    T load() const {
        CriticalSection cs;
        return value_;                       // a consistent copy
    }
    void store(const T& v) {
        CriticalSection cs;
        value_ = v;
    }

private:
    T value_{};
};

// ---- Example: a 64-bit uptime is not atomic on a 32-bit MCU ----
static InterruptGuarded<std::uint64_t> uptimeUs;

extern "C" void TIM2_IRQHandler() {
    uptimeUs.with([](std::uint64_t& t) { t += 1000; });
}

std::uint64_t uptimeMicros() { return uptimeUs.load(); }

// ---- Example: several fields that must stay consistent ----
struct RxStats {
    std::uint32_t frames;
    std::uint32_t errors;
    std::uint32_t bytes;
};
static RxStats rxStats;          // updated by the CAN ISR

void countFrameFromIsr(std::uint8_t length, bool ok) {
    CriticalSection cs;          // a higher-priority ISR may also touch rxStats
    ++rxStats.frames;
    if (!ok) ++rxStats.errors;
    rxStats.bytes += length;
}

RxStats rxSnapshot() {
    CriticalSection cs;
    return rxStats;              // copy out under the lock; process the copy afterwards
}

// ---- Example: a bus shared between tasks ----
static Mutex i2cBus;

bool readSensor(std::int16_t& out) {
    ScopedLock<Mutex> lock(i2cBus);
    const bool ok = true;        // i2c transaction here
    if (!ok) return false;       // the destructor still releases the bus
    out = 0;
    return true;
}
`,
    c: String.raw`
/* Critical section in C: save and restore the interrupt mask, as a macro pair or a scoped block */
#include <stdbool.h>
#include <stdint.h>

/* ---- Port: interrupt masking for your target (host stubs here) ---- */
typedef uint32_t irq_state_t;

static inline irq_state_t irq_save(void)
{
    return 0u;      /* Cortex-M: irq_state_t m = __get_PRIMASK(); __disable_irq(); return m; */
}

static inline void irq_restore(irq_state_t m)
{
    (void)m;        /* __set_PRIMASK(m); */
}

/* Form 1: an explicit pair. Keep one exit point between them. */
#define CRITICAL_ENTER()  irq_state_t cs_saved_ = irq_save()
#define CRITICAL_EXIT()   irq_restore(cs_saved_)

/* Form 2: a scoped block that restores on leaving it normally.
 * Never 'return', 'break' or 'goto' out of it: that skips the restore. */
#define CRITICAL_SECTION \
    for (irq_state_t cs_s_ = irq_save(), cs_once_ = 1u; cs_once_ != 0u; irq_restore(cs_s_), cs_once_ = 0u)

/* ---- Example: a 64-bit uptime is not atomic on a 32-bit MCU ---- */
static volatile uint64_t uptime_us;

void TIM2_IRQHandler(void)
{
    CRITICAL_SECTION {
        uptime_us += 1000u;
    }
}

uint64_t uptime_micros(void)
{
    uint64_t t = 0u;
    CRITICAL_SECTION {
        t = uptime_us;
    }
    return t;
}

/* ---- Example: several fields that must stay consistent ---- */
typedef struct {
    uint32_t frames;
    uint32_t errors;
    uint32_t bytes;
} rx_stats_t;

static rx_stats_t rx_stats;         /* updated by the CAN ISR */

void count_frame_from_isr(uint8_t length, bool ok)
{
    CRITICAL_ENTER();               /* a higher-priority ISR may also touch rx_stats */
    rx_stats.frames++;
    if (!ok) {
        rx_stats.errors++;
    }
    rx_stats.bytes += length;
    CRITICAL_EXIT();
}

rx_stats_t rx_snapshot(void)
{
    rx_stats_t copy;
    CRITICAL_ENTER();
    copy = rx_stats;                /* copy out under the lock; process the copy afterwards */
    CRITICAL_EXIT();
    return copy;
}

/* ---- Example: a bus shared between tasks, with one exit point ---- */
typedef struct { int unused; } mutex_t;
static void mutex_lock(mutex_t *m) { (void)m; /* xSemaphoreTake(m->handle, portMAX_DELAY); */ }
static void mutex_unlock(mutex_t *m) { (void)m; /* xSemaphoreGive(m->handle); */ }

static mutex_t i2c_bus;

bool read_sensor(int16_t *out)
{
    bool ok;
    mutex_lock(&i2c_bus);
    ok = true;                      /* i2c transaction here */
    if (ok) {
        *out = 0;
    }
    mutex_unlock(&i2c_bus);         /* single exit path, so the unlock cannot be skipped */
    return ok;
}
`
  }
});
