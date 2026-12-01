DP.registerPattern({
  id: 'object-pool',
  name: 'Object pool',
  category: 'embedded',
  group: 'memory',
  aka: ['Resource pool', 'Free list'],
  intent: 'Preallocate a fixed number of objects of one type and hand them out and take them back at runtime, constructing and resetting them in place, instead of creating and destroying them on the heap.',
  problem: 'Connections, software timers, sessions or transactions come and go at runtime. Allocating them with `new` or `malloc` brings fragmentation and unbounded timing; a fixed global array with ad hoc "used" flags spreads the bookkeeping over the code and is easy to get wrong.',
  solution: 'Reserve static storage for N objects and track which slots are live in a small bitmask. `create()` claims a free slot and constructs the object there with placement new (or an init function in C), `destroy()` runs the destructor and frees the slot, and `forEach()` visits every live object. The pool rejects foreign and already-freed pointers, and reports how many objects are live and how often it ran out.',
  applicability: [
    'Objects of one type have dynamic lifetimes, but their maximum number is known.',
    'Creating and destroying them must be fast and deterministic.',
    'Something must iterate over all live objects, such as ticking every active timer.',
    'Reusing objects is cheaper than rebuilding them (preallocated buffers, initialized peripherals).'
  ],
  participants: [
    ['Pool', 'Static storage for N objects plus an in-use bitmask.'],
    ['Pooled object', 'The type being managed; constructed in place and reset on reuse.'],
    ['Client', 'Calls `create()` and `destroy()`, and never `new` or `delete`.'],
    ['Statistics', 'Live count and failed requests, for sizing.']
  ],
  pros: [
    'No heap: memory is fixed at build time and lifetimes are still dynamic.',
    'Constructors and destructors run as usual, so objects start from a clean state.',
    'Iterating over live objects is built in.',
    'Double frees and foreign pointers are detected instead of corrupting memory.'
  ],
  cons: [
    'The maximum count is fixed; running out must be handled by the caller.',
    'Memory for all N objects is reserved even when few are in use.',
    'Pointers to destroyed objects stay valid addresses; use handles if stale references are a risk.'
  ],
  related: ['fixed-block-pool', 'handle', 'flyweight', 'prototype'],
  keywords: ['object pool', 'pool', 'preallocate', 'placement new', 'reuse', 'timers', 'connections', 'sessions', 'no heap', 'static', 'free list'],
  embedded: {
    useCases: [
      {
        title: 'Software timers',
        text: 'A pool of timer objects ticked from one place; modules create one-shot or periodic timers at runtime without any heap.'
      },
      {
        title: 'Network connections and sessions',
        text: 'A TCP, MQTT or BLE stack keeps a pool of connection objects sized to the maximum number of peers it supports.'
      },
      {
        title: 'Transactions in flight',
        text: 'Outstanding Modbus requests or SPI transfers live in a small pool until their response or timeout arrives.'
      }
    ],
    notes: [
      'Size the pool to the real maximum (connections, peers, timers) and decide up front what happens when it is full.',
      'If other code keeps references to pooled objects, give out handles with a generation count so stale references are detected (see Handle).',
      'Only call `create()` and `destroy()` from task context unless the object\'s constructor and destructor are ISR-safe; the slot bookkeeping itself is.',
      'A bitmask limits the pool to 32 objects here; use an array of masks or a free list for larger pools.'
    ]
  },
  cStyle: 'In C the pool is a `static` array of structs plus an in-use bitmask, with `*_create()` and `*_destroy()` functions that initialize and clear the struct. The type is fixed per pool, so each pooled type gets its own small pool (or a macro generates them).',
  templates: {
    cpp: String.raw`
// Object pool - generic template (C++17, static storage, placement new, no heap)
#include <cstddef>
#include <cstdint>
#include <new>
#include <utility>

// ---- Port: interrupt masking for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
}  // namespace port

template <typename T, std::size_t N>
class ObjectPool {
    static_assert(N > 0 && N <= 32, "the in-use mask is 32 bits");

public:
    ObjectPool() = default;
    ObjectPool(const ObjectPool&) = delete;
    ObjectPool& operator=(const ObjectPool&) = delete;

    // Construct an object in a free slot. Returns nullptr when all N are in use.
    template <typename... Args>
    T* create(Args&&... args) {
        const int slot = claimSlot();
        if (slot < 0) return nullptr;
        return new (&slots_[slot]) T(std::forward<Args>(args)...);
    }

    // Destroy an object and free its slot. Returns false for a foreign or already-destroyed pointer.
    bool destroy(T* obj) {
        const int slot = indexOf(obj);
        if (slot < 0 || !isLive(static_cast<std::size_t>(slot))) return false;
        obj->~T();
        const std::uint32_t s = port::irqSave();
        inUse_ &= ~(1u << slot);
        port::irqRestore(s);
        return true;
    }

    // Visit every live object.
    template <typename Fn>
    void forEach(Fn&& fn) {
        for (std::size_t i = 0; i < N; ++i) {
            if (isLive(i)) fn(*object(i));
        }
    }

    std::size_t live() const {
        std::size_t n = 0;
        for (std::uint32_t m = inUse_; m != 0; m &= m - 1) ++n;
        return n;
    }
    static constexpr std::size_t capacity() { return N; }
    std::uint32_t failures() const { return failures_; }

private:
    struct alignas(T) Slot {
        unsigned char bytes[sizeof(T)];
    };

    bool isLive(std::size_t i) const { return (inUse_ & (1u << i)) != 0; }
    T* object(std::size_t i) { return std::launder(reinterpret_cast<T*>(&slots_[i])); }

    int claimSlot() {
        const std::uint32_t s = port::irqSave();
        for (std::size_t i = 0; i < N; ++i) {
            if (!isLive(i)) {
                inUse_ |= 1u << i;
                port::irqRestore(s);
                return static_cast<int>(i);
            }
        }
        ++failures_;
        port::irqRestore(s);
        return -1;
    }

    int indexOf(const T* p) const {
        const auto a = reinterpret_cast<std::uintptr_t>(p);
        const auto base = reinterpret_cast<std::uintptr_t>(&slots_[0]);
        if (a < base || a >= base + sizeof slots_ || (a - base) % sizeof(Slot) != 0) return -1;
        return static_cast<int>((a - base) / sizeof(Slot));
    }

    Slot slots_[N];
    std::uint32_t inUse_ = 0;
    std::uint32_t failures_ = 0;
};

// ---- Example: software timers created and destroyed at runtime ----
class SoftTimer {
public:
    using Callback = void (*)(void* context);

    SoftTimer(std::uint32_t periodTicks, Callback cb, void* context)
        : period_(periodTicks), remaining_(periodTicks), cb_(cb), context_(context) {}

    void tick() {
        if (remaining_ > 0 && --remaining_ == 0) {
            remaining_ = period_;
            cb_(context_);
        }
    }

private:
    std::uint32_t period_;
    std::uint32_t remaining_;
    Callback cb_;
    void* context_;
};

static ObjectPool<SoftTimer, 8> timers;

// Call once per tick from the main loop or a timer task.
void tickAllTimers() {
    timers.forEach([](SoftTimer& t) { t.tick(); });
}

static void toggleLed(void*) { /* toggle the status LED */ }

// ---- Example usage ----
void exampleUsage() {
    SoftTimer* blink = timers.create(500u, toggleLed, nullptr);
    if (blink == nullptr) return;      // pool exhausted: handle it, do not ignore it
    for (int i = 0; i < 1000; ++i) tickAllTimers();
    timers.destroy(blink);
}
`,
    c: String.raw`
/* Object pool in C: a static array of structs plus an in-use bitmask */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }

/* ---- The pooled type: a software timer ---- */
typedef void (*timer_cb)(void *context);

typedef struct {
    uint32_t period;
    uint32_t remaining;
    timer_cb cb;
    void *context;
} soft_timer_t;

/* ---- The pool ---- */
#define TIMER_POOL_SIZE 8u              /* at most 32 with one mask */

static soft_timer_t timer_slots[TIMER_POOL_SIZE];
static uint32_t timer_in_use;           /* bit i set: timer_slots[i] is live */
static uint32_t timer_failures;

/* Claim a free slot and initialize it (the "constructor"). Returns NULL when all are in use. */
soft_timer_t *soft_timer_create(uint32_t period_ticks, timer_cb cb, void *context)
{
    soft_timer_t *t = NULL;
    unsigned i;
    uint32_t s = irq_save();
    for (i = 0u; i < TIMER_POOL_SIZE; i++) {
        if ((timer_in_use & (1uL << i)) == 0u) {
            timer_in_use |= 1uL << i;
            t = &timer_slots[i];
            break;
        }
    }
    if (t == NULL) {
        timer_failures++;
    }
    irq_restore(s);
    if (t != NULL) {
        t->period = period_ticks;
        t->remaining = period_ticks;
        t->cb = cb;
        t->context = context;
    }
    return t;
}

/* Free a slot. Returns false for a foreign or already-destroyed pointer. */
bool soft_timer_destroy(soft_timer_t *t)
{
    uintptr_t a = (uintptr_t)t;
    uintptr_t base = (uintptr_t)&timer_slots[0];
    size_t i;
    uint32_t s;
    bool ok;
    if (a < base || a >= base + sizeof timer_slots || (a - base) % sizeof timer_slots[0] != 0u) {
        return false;
    }
    i = (a - base) / sizeof timer_slots[0];
    s = irq_save();
    ok = (timer_in_use & (1uL << i)) != 0u;
    timer_in_use &= ~(1uL << i);
    irq_restore(s);
    return ok;
}

/* Visit every live timer. Call once per tick from the main loop or a timer task. */
void soft_timers_tick(void)
{
    unsigned i;
    for (i = 0u; i < TIMER_POOL_SIZE; i++) {
        soft_timer_t *t = &timer_slots[i];
        if ((timer_in_use & (1uL << i)) == 0u) {
            continue;
        }
        if (t->remaining > 0u && --t->remaining == 0u) {
            t->remaining = t->period;
            t->cb(t->context);
        }
    }
}

/* ---- Example usage ---- */
static void toggle_led(void *context) { (void)context; /* toggle the status LED */ }

void example_usage(void)
{
    int i;
    soft_timer_t *blink = soft_timer_create(500u, toggle_led, NULL);
    if (blink == NULL) {
        return;                         /* pool exhausted: handle it, do not ignore it */
    }
    for (i = 0; i < 1000; i++) {
        soft_timers_tick();
    }
    (void)soft_timer_destroy(blink);
}
`
  }
});
