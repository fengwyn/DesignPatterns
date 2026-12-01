DP.registerPattern({
  id: 'event-loop',
  name: 'Event loop',
  category: 'embedded',
  group: 'events',
  aka: ['Super loop with event queue', 'Message pump', 'Run-to-completion loop'],
  intent: 'Let interrupts post small events into a queue, and have one main loop take them out and dispatch each to its handler, sleeping whenever the queue is empty.',
  problem: 'A classic super loop polls every module in turn: it burns power, its latency depends on how long the slowest module takes, and flags set by ISRs are easy to miss or to handle twice. Work that does not belong in an ISR has nowhere obvious to go.',
  solution: 'Interrupt handlers capture what they need (a byte, a sample, a pin number) and post an event into an ISR-safe queue. The main loop takes the next event and calls the handler for its signal through a table; the handler runs to completion. When the queue is empty, the loop masks interrupts, checks again and only then sleeps, so an event posted at the last moment still wakes it.',
  applicability: [
    'Bare-metal firmware without an RTOS, or a single task that owns a whole subsystem.',
    'Work is triggered by interrupts and timers and should run outside interrupt context.',
    'The CPU should sleep when there is nothing to do.',
    'You are replacing a polling super loop and its global flags.'
  ],
  participants: [
    ['Event', 'A signal and a small parameter, copied by value.'],
    ['Event queue', 'Fixed-size FIFO that ISRs post into and the loop takes from, with interrupts masked briefly.'],
    ['Handler table', 'One function per signal, indexed by the signal.'],
    ['Loop', 'Takes an event, dispatches it, and sleeps without a race when the queue is empty.']
  ],
  pros: [
    'ISRs stay short and the work runs in one predictable context, with no locking between handlers.',
    'The CPU sleeps whenever there is nothing to do.',
    'Events are queued, so a burst is not lost the way a single flag would lose it.',
    'Simple, small and easy to trace: log every event as it is dispatched.'
  ],
  cons: [
    'A long handler delays every other event; long jobs must be split into steps.',
    'No priorities in the plain form; urgent events wait behind earlier ones.',
    'The queue must be sized for the worst burst, and overflow must be handled.'
  ],
  related: ['active-object', 'deferred-interrupt', 'reactor', 'command', 'ring-buffer'],
  keywords: ['event loop', 'super loop', 'main loop', 'event queue', 'message pump', 'dispatch', 'wfi', 'sleep', 'low power', 'isr', 'bare metal', 'run to completion'],
  embedded: {
    useCases: [
      {
        title: 'Low-power sensor nodes',
        text: 'The RTC alarm, the radio and a button post events, and the MCU spends the rest of its time in sleep mode, waking only to handle one event at a time.'
      },
      {
        title: 'Replacing a polling super loop',
        text: 'Global flags set by ISRs become events, so nothing is missed when two interrupts arrive between passes, and latency no longer depends on the slowest module.'
      },
      {
        title: 'Single-task subsystems on an RTOS',
        text: 'A comms task blocks on its message queue and dispatches frames, timeouts and commands through the same handler table.'
      }
    ],
    notes: [
      'The sleep is race-free on Cortex-M: mask with PRIMASK, check the queue, `__WFI()`, unmask. WFI still wakes on the pending interrupt, which then runs as soon as interrupts are unmasked.',
      'Keep handlers short. Split long work into steps that post an event to continue, so other events get a turn in between.',
      'Count queue overflows and record the high-water mark during testing, then size the queue from that.',
      'If some events are urgent, use two queues (high and low priority) and always drain the high one first.'
    ]
  },
  cStyle: 'This is plain C: an array of event structs with head and count indexes, a `static const` array of handler function pointers indexed by an enum, and a `for (;;)` loop in `main()`.',
  templates: {
    cpp: String.raw`
// Event loop - generic template (C++17, ISR-fed event queue and handler table, no heap)
#include <cstddef>
#include <cstdint>

// ---- Port: interrupt masking and sleep for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
inline void waitForInterrupt() { /* __WFI(); */ }
}  // namespace port

enum class Signal : std::uint8_t { Tick, RxByte, ButtonDown, AdcDone, Count };

struct Event {
    Signal signal;
    std::uint16_t param;
};

// ---- ISR-safe event queue ----
class EventQueue {
public:
    static constexpr std::size_t kDepth = 16;

    // Call from ISRs or from handlers.
    bool post(Signal signal, std::uint16_t param = 0) {
        const std::uint32_t s = port::irqSave();
        const bool ok = count_ < kDepth;
        if (ok) {
            buf_[(head_ + count_) % kDepth] = Event{signal, param};
            ++count_;
        } else {
            ++overflows_;
        }
        port::irqRestore(s);
        return ok;
    }

    bool tryTake(Event& e) {
        const std::uint32_t s = port::irqSave();
        const bool got = takeLocked(e);
        port::irqRestore(s);
        return got;
    }

    // Next event; sleeps until an interrupt posts one. Masking first means no event is ever missed:
    // WFI wakes on the pending interrupt, and its ISR runs as soon as interrupts are unmasked.
    Event wait() {
        for (;;) {
            Event e{};
            const std::uint32_t s = port::irqSave();
            if (takeLocked(e)) {
                port::irqRestore(s);
                return e;
            }
            port::waitForInterrupt();
            port::irqRestore(s);
        }
    }

    std::uint32_t overflows() const { return overflows_; }

private:
    bool takeLocked(Event& e) {
        if (count_ == 0) return false;
        e = buf_[head_];
        head_ = (head_ + 1) % kDepth;
        --count_;
        return true;
    }

    Event buf_[kDepth] = {};
    std::size_t head_ = 0;
    std::size_t count_ = 0;
    std::uint32_t overflows_ = 0;
};

static EventQueue events;

// ---- Handlers: one per signal, all run in main-loop context, each to completion ----
using Handler = void (*)(std::uint16_t param);

static void onTick(std::uint16_t) { /* software timers, LED blink, slow polling */ }
static void onRxByte(std::uint16_t byte) { (void)byte; /* feed the protocol parser */ }
static void onButtonDown(std::uint16_t pin) { (void)pin; /* start debouncing, change mode */ }
static void onAdcDone(std::uint16_t sample) { (void)sample; /* filter, check limits */ }

static constexpr Handler kHandlers[] = {onTick, onRxByte, onButtonDown, onAdcDone};
static_assert(sizeof kHandlers / sizeof kHandlers[0] == static_cast<std::size_t>(Signal::Count),
              "one handler per signal");

static void dispatch(const Event& e) {
    const auto i = static_cast<std::size_t>(e.signal);
    if (i < static_cast<std::size_t>(Signal::Count)) kHandlers[i](e.param);
}

// ---- ISRs: capture, post, return ----
extern "C" void SysTick_Handler() { events.post(Signal::Tick); }
extern "C" void USART1_IRQHandler() {
    const std::uint8_t byte = 0;      // = USART1->DR (reading it clears the interrupt)
    events.post(Signal::RxByte, byte);
}
extern "C" void ADC1_IRQHandler() {
    const std::uint16_t sample = 0;   // = ADC1->DR
    events.post(Signal::AdcDone, sample);
}

// ---- The loop: the end of main() ----
[[noreturn]] void runEventLoop() {
    for (;;) {
        dispatch(events.wait());
    }
}
`,
    c: String.raw`
/* Event loop in C: ISRs post events, main() dispatches them through a handler table */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking and sleep for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }
static inline void wait_for_interrupt(void) { /* __WFI(); */ }

typedef enum { SIG_TICK, SIG_RX_BYTE, SIG_BUTTON_DOWN, SIG_ADC_DONE, SIG_COUNT } signal_t;

typedef struct {
    uint8_t signal;
    uint16_t param;
} event_t;

/* ---- ISR-safe event queue ---- */
#define EVQ_DEPTH 16u

static event_t evq_buf[EVQ_DEPTH];
static uint8_t evq_head;
static uint8_t evq_count;
static uint32_t evq_overflows;

/* Call from ISRs or from handlers. */
bool evq_post(signal_t signal, uint16_t param)
{
    bool ok;
    uint32_t s = irq_save();
    ok = evq_count < EVQ_DEPTH;
    if (ok) {
        event_t *slot = &evq_buf[(evq_head + evq_count) % EVQ_DEPTH];
        slot->signal = (uint8_t)signal;
        slot->param = param;
        evq_count++;
    } else {
        evq_overflows++;
    }
    irq_restore(s);
    return ok;
}

/* Interrupts must be masked by the caller. */
static bool evq_take_locked(event_t *e)
{
    if (evq_count == 0u) {
        return false;
    }
    *e = evq_buf[evq_head];
    evq_head = (uint8_t)((evq_head + 1u) % EVQ_DEPTH);
    evq_count--;
    return true;
}

bool evq_try_take(event_t *e)
{
    bool got;
    uint32_t s = irq_save();
    got = evq_take_locked(e);
    irq_restore(s);
    return got;
}

/* Next event; sleeps until an interrupt posts one. Masking first means no event is missed:
 * WFI wakes on the pending interrupt, and its ISR runs as soon as interrupts are unmasked. */
static event_t evq_wait(void)
{
    for (;;) {
        event_t e;
        uint32_t s = irq_save();
        if (evq_take_locked(&e)) {
            irq_restore(s);
            return e;
        }
        wait_for_interrupt();
        irq_restore(s);
    }
}

/* ---- Handlers: one per signal, all run in main-loop context, each to completion ---- */
typedef void (*handler_fn)(uint16_t param);

static void on_tick(uint16_t param) { (void)param; /* software timers, LED blink, slow polling */ }
static void on_rx_byte(uint16_t byte) { (void)byte; /* feed the protocol parser */ }
static void on_button_down(uint16_t pin) { (void)pin; /* start debouncing, change mode */ }
static void on_adc_done(uint16_t sample) { (void)sample; /* filter, check limits */ }

static const handler_fn handlers[SIG_COUNT] = {
    [SIG_TICK]        = on_tick,
    [SIG_RX_BYTE]     = on_rx_byte,
    [SIG_BUTTON_DOWN] = on_button_down,
    [SIG_ADC_DONE]    = on_adc_done,
};

void dispatch(const event_t *e)
{
    if (e->signal < SIG_COUNT && handlers[e->signal] != NULL) {
        handlers[e->signal](e->param);
    }
}

/* ---- ISRs: capture, post, return ---- */
void SysTick_Handler(void) { (void)evq_post(SIG_TICK, 0u); }

void USART1_IRQHandler(void)
{
    uint8_t byte = 0u;      /* = USART1->DR (reading it clears the interrupt) */
    (void)evq_post(SIG_RX_BYTE, byte);
}

void ADC1_IRQHandler(void)
{
    uint16_t sample = 0u;   /* = ADC1->DR */
    (void)evq_post(SIG_ADC_DONE, sample);
}

/* ---- The loop: the end of main() ---- */
void run_event_loop(void)
{
    for (;;) {
        event_t e = evq_wait();
        dispatch(&e);
    }
}
`
  }
});
