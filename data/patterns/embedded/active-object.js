DP.registerPattern({
  id: 'active-object',
  name: 'Active Object',
  category: 'embedded',
  group: 'events',
  aka: ['Actor', 'Concurrent object'],
  intent: 'Give an object its own event queue and its own thread of execution, so that other code interacts with it only by posting events and never by calling into it or sharing its data.',
  problem: 'Several tasks and interrupts call into the same module, so its data needs mutexes, the locking order grows fragile, and priority inversion or deadlocks appear. Blocking calls inside one module stall everything that called it.',
  solution: 'Encapsulate each module as an active object: private data, a private event queue, and a dispatch function (usually a state machine) that processes one event at a time to completion. Other code, including ISRs, only posts events into the queue. Each active object runs in its own RTOS task, or all of them share one cooperative scheduler that always runs the highest-priority object with a pending event.',
  applicability: [
    'Several concurrent activities share data and mutex-based locking is getting fragile.',
    'Modules should communicate asynchronously and never block each other.',
    'You want each module to be a state machine that processes one event at a time.',
    'The design must run on an RTOS today and possibly on a bare-metal scheduler tomorrow, or the reverse.'
  ],
  participants: [
    ['Active object', 'Private data, a private event queue and a dispatch function; runs in its own context.'],
    ['Event', 'A small message: a signal and its parameters, posted by value.'],
    ['Event queue', 'Fixed-size queue that ISRs and other active objects post into.'],
    ['Scheduler', 'An RTOS task per object, or a cooperative loop that runs the highest-priority ready object.']
  ],
  pros: [
    'No shared state, so no mutexes inside the application: data races are designed out.',
    'Each event runs to completion, so the object\'s state is always consistent when the next event arrives.',
    'Works the same on an RTOS (one task each) and on bare metal (one cooperative loop).',
    'Natural fit for state machines and for tracing: every interaction is a recorded event.'
  ],
  cons: [
    'Asynchronous request and reply is more code than a direct function call.',
    'Queues need sizing, and a full queue must be handled.',
    'Each object in its own RTOS task costs a stack per object.'
  ],
  related: ['event-loop', 'hierarchical-state-machine', 'publish-subscribe', 'command', 'mediator'],
  keywords: ['active object', 'actor', 'event queue', 'message passing', 'rtos', 'task', 'thread', 'run to completion', 'qp', 'concurrency', 'mailbox'],
  embedded: {
    useCases: [
      {
        title: 'One task per subsystem',
        text: 'The radio, the display and the sensor manager are each an active object with its own queue, so no module ever locks another one\'s data.'
      },
      {
        title: 'Bare-metal event-driven firmware',
        text: 'A cooperative scheduler runs all active objects on one stack and sleeps when every queue is empty, which suits low-power MCUs without an RTOS.'
      },
      {
        title: 'Protocol handlers',
        text: 'A Modbus or BLE handler receives frames as events from the driver ISR, processes them in its state machine, and posts replies to the transmitter object.'
      }
    ],
    notes: [
      'Post events by value and keep them small; for large payloads post a pointer to a pool block (see Fixed-block pool) and pass ownership with it.',
      'Never block inside `dispatch()`: no delays and no waiting on mutexes. Start the operation and handle its completion as another event.',
      'Treat a full queue as a design error: count drops, assert in debug builds, and size queues from measured high-water marks.',
      'With an RTOS, each object\'s task is `for (;;) { receive(queue, &e, forever); dispatch(e); }`; the rest of the code does not change.'
    ]
  },
  cStyle: 'In C an active object is a struct whose first member is a base struct holding the queue and a dispatch function pointer. Concrete objects embed it first, so the scheduler handles them all through the base pointer, and the dispatch function casts back to the concrete type.',
  templates: {
    cpp: String.raw`
// Active Object - generic template (C++17, cooperative run-to-completion scheduler, no heap)
#include <cstddef>
#include <cstdint>

// ---- Port: interrupt masking and sleep for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
inline void waitForInterrupt() { /* __WFI(); wakes on a pending IRQ even while masked */ }
}  // namespace port

struct Event {
    std::uint8_t signal;
    std::uint16_t param;
};

// ---- Fixed-size FIFO of events; the caller holds the lock ----
template <std::size_t N>
class EventQueue {
public:
    bool push(const Event& e) {
        if (count_ == N) return false;
        buf_[(head_ + count_) % N] = e;
        ++count_;
        return true;
    }
    bool pop(Event& e) {
        if (count_ == 0) return false;
        e = buf_[head_];
        head_ = (head_ + 1) % N;
        --count_;
        return true;
    }
    bool empty() const { return count_ == 0; }

private:
    Event buf_[N] = {};
    std::size_t head_ = 0;
    std::size_t count_ = 0;
};

// ---- Active object base: private queue, run-to-completion dispatch ----
class ActiveObject {
public:
    static constexpr std::size_t kQueueDepth = 8;

    // The only way other code talks to an active object. Safe from ISRs and other objects.
    bool post(const Event& e) {
        const std::uint32_t s = port::irqSave();
        const bool ok = queue_.push(e);
        if (!ok) ++dropped_;
        port::irqRestore(s);
        return ok;
    }

    // Take one event and run it to completion. Returns false if the queue was empty.
    bool step() {
        Event e{};
        const std::uint32_t s = port::irqSave();
        const bool got = queue_.pop(e);
        port::irqRestore(s);
        if (got) dispatch(e);
        return got;
    }

    bool hasEvents() const { return !queue_.empty(); }       // call with interrupts masked
    std::uint32_t dropped() const { return dropped_; }

protected:
    ~ActiveObject() = default;                  // never deleted through the base
    virtual void dispatch(const Event& e) = 0;  // runs in this object's own context

private:
    EventQueue<kQueueDepth> queue_;
    std::uint32_t dropped_ = 0;
};

// ---- Cooperative scheduler: the highest-priority object with an event runs first ----
// With an RTOS, give each object its own task instead: for (;;) { receive(q, e, forever); dispatch(e); }
class Scheduler {
public:
    // 'objects' is ordered from highest to lowest priority.
    Scheduler(ActiveObject* const* objects, std::size_t count) : objects_(objects), count_(count) {}

    bool runOnce() {
        for (std::size_t i = 0; i < count_; ++i) {
            if (objects_[i]->step()) return true;
        }
        return false;
    }

    [[noreturn]] void run() {
        for (;;) {
            if (runOnce()) continue;
            const std::uint32_t s = port::irqSave();      // check and sleep without a race
            if (!anyEvents()) port::waitForInterrupt();
            port::irqRestore(s);
        }
    }

private:
    bool anyEvents() const {
        for (std::size_t i = 0; i < count_; ++i) {
            if (objects_[i]->hasEvents()) return true;
        }
        return false;
    }

    ActiveObject* const* objects_;
    std::size_t count_;
};

// ---- Example: two active objects that only talk through events ----
enum Signal : std::uint8_t { kTick, kButton, kBlinkOn, kBlinkOff };

class Blinky final : public ActiveObject {
protected:
    void dispatch(const Event& e) override {
        switch (e.signal) {
        case kTick:     if (enabled_) ledOn_ = !ledOn_; /* write the LED pin */ break;
        case kBlinkOn:  enabled_ = true; break;
        case kBlinkOff: enabled_ = false; ledOn_ = false; break;
        default:        break;
        }
    }

private:
    bool enabled_ = false;
    bool ledOn_ = false;
};

class ButtonMonitor final : public ActiveObject {
public:
    explicit ButtonMonitor(ActiveObject& blinky) : blinky_(blinky) {}

protected:
    void dispatch(const Event& e) override {
        if (e.signal != kButton) return;
        on_ = !on_;
        blinky_.post(Event{on_ ? kBlinkOn : kBlinkOff, 0});
    }

private:
    ActiveObject& blinky_;
    bool on_ = false;
};

static Blinky blinky;
static ButtonMonitor buttons(blinky);
static ActiveObject* const kByPriority[] = {&buttons, &blinky};

// ISRs only post events.
extern "C" void SysTick_Handler() { blinky.post(Event{kTick, 0}); }
extern "C" void EXTI0_IRQHandler() { buttons.post(Event{kButton, 0}); }

// ---- Example usage: the end of main() ----
void runApplication() {
    Scheduler scheduler(kByPriority, sizeof kByPriority / sizeof kByPriority[0]);
    scheduler.run();
}
`,
    c: String.raw`
/* Active Object in C: base struct with a private queue, concrete objects embed it first */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking and sleep for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }
static inline void wait_for_interrupt(void) { /* __WFI(); wakes on a pending IRQ even while masked */ }

typedef struct {
    uint8_t signal;
    uint16_t param;
} event_t;

#define AO_QUEUE_DEPTH 8u

typedef struct active_object active_object_t;
typedef void (*dispatch_fn)(active_object_t *self, const event_t *e);

/* ---- Base "class": every active object starts with this struct ---- */
struct active_object {
    dispatch_fn dispatch;               /* runs in this object's own context */
    event_t queue[AO_QUEUE_DEPTH];
    uint8_t head;
    uint8_t count;
    uint16_t dropped;
};

void ao_init(active_object_t *ao, dispatch_fn dispatch)
{
    ao->dispatch = dispatch;
    ao->head = 0u;
    ao->count = 0u;
    ao->dropped = 0u;
}

/* The only way other code talks to an active object. Safe from ISRs and other objects. */
bool ao_post(active_object_t *ao, uint8_t signal, uint16_t param)
{
    bool ok = false;
    uint32_t s = irq_save();
    if (ao->count < AO_QUEUE_DEPTH) {
        event_t *slot = &ao->queue[(ao->head + ao->count) % AO_QUEUE_DEPTH];
        slot->signal = signal;
        slot->param = param;
        ao->count++;
        ok = true;
    } else {
        ao->dropped++;
    }
    irq_restore(s);
    return ok;
}

/* Take one event and run it to completion. Returns false if the queue was empty. */
bool ao_step(active_object_t *ao)
{
    event_t e;
    bool got = false;
    uint32_t s = irq_save();
    if (ao->count > 0u) {
        e = ao->queue[ao->head];
        ao->head = (uint8_t)((ao->head + 1u) % AO_QUEUE_DEPTH);
        ao->count--;
        got = true;
    }
    irq_restore(s);
    if (got) {
        ao->dispatch(ao, &e);
    }
    return got;
}

/* ---- Cooperative scheduler: 'aos' ordered from highest to lowest priority ---- */
/* With an RTOS, give each object its own task instead: for (;;) { receive(q, &e, forever); dispatch(&e); } */
bool scheduler_run_once(active_object_t *const *aos, size_t n)
{
    size_t i;
    for (i = 0; i < n; i++) {
        if (ao_step(aos[i])) {
            return true;
        }
    }
    return false;
}

void scheduler_run(active_object_t *const *aos, size_t n)
{
    for (;;) {
        size_t i;
        bool pending = false;
        uint32_t s;
        if (scheduler_run_once(aos, n)) {
            continue;
        }
        s = irq_save();                         /* check and sleep without a race */
        for (i = 0; i < n; i++) {
            pending = pending || aos[i]->count > 0u;
        }
        if (!pending) {
            wait_for_interrupt();
        }
        irq_restore(s);
    }
}

/* ---- Example: two active objects that only talk through events ---- */
enum { SIG_TICK, SIG_BUTTON, SIG_BLINK_ON, SIG_BLINK_OFF };

typedef struct {
    active_object_t super;                      /* must be first */
    bool enabled;
    bool led_on;
} blinky_t;

typedef struct {
    active_object_t super;                      /* must be first */
    active_object_t *blinky;
    bool on;
} button_monitor_t;

static void blinky_dispatch(active_object_t *self, const event_t *e)
{
    blinky_t *me = (blinky_t *)self;
    switch (e->signal) {
    case SIG_TICK:      if (me->enabled) { me->led_on = !me->led_on; /* write the LED pin */ } break;
    case SIG_BLINK_ON:  me->enabled = true; break;
    case SIG_BLINK_OFF: me->enabled = false; me->led_on = false; break;
    default:            break;
    }
}

static void buttons_dispatch(active_object_t *self, const event_t *e)
{
    button_monitor_t *me = (button_monitor_t *)self;
    if (e->signal != SIG_BUTTON) {
        return;
    }
    me->on = !me->on;
    (void)ao_post(me->blinky, me->on ? SIG_BLINK_ON : SIG_BLINK_OFF, 0u);
}

static blinky_t blinky;
static button_monitor_t buttons;
static active_object_t *const by_priority[] = { &buttons.super, &blinky.super };

/* ISRs only post events. */
void SysTick_Handler(void) { (void)ao_post(&blinky.super, SIG_TICK, 0u); }
void EXTI0_IRQHandler(void) { (void)ao_post(&buttons.super, SIG_BUTTON, 0u); }

/* ---- Example usage: the end of main() ---- */
void run_application(void)
{
    ao_init(&blinky.super, blinky_dispatch);
    ao_init(&buttons.super, buttons_dispatch);
    buttons.blinky = &blinky.super;
    scheduler_run(by_priority, sizeof by_priority / sizeof by_priority[0]);
}
`
  }
});
