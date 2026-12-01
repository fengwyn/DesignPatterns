DP.registerPattern({
  id: 'reactor',
  name: 'Reactor',
  category: 'embedded',
  group: 'events',
  aka: ['Dispatcher', 'Event demultiplexer', 'Select loop'],
  intent: 'Wait for any of several I/O sources to become ready, then dispatch each ready source to the handler registered for it, all from one thread.',
  problem: 'A device talks to a UART, an SPI peripheral, a timer and some GPIOs. Polling each in turn wastes CPU and adds latency, one blocking read per source needs a thread per source, and each driver ends up with its own wait loop.',
  solution: 'Split waiting from handling. A demultiplexer records which sources are ready (ISRs set one bit per source, or `poll()` reports ready file descriptors on embedded Linux). The reactor waits until at least one is ready, takes the whole ready set at once and calls the handler registered for each ready source. Handlers never block; they consume what is available and return.',
  applicability: [
    'One thread must service several I/O sources without blocking on any one of them.',
    'Interrupts signal readiness, and the real work should run outside the ISR.',
    'On embedded Linux, several file descriptors (sockets, serial ports, timerfd) need one event loop.',
    'Handlers for each source should be pluggable and independent.'
  ],
  participants: [
    ['Event source', 'A peripheral, file descriptor or timer that can become ready.'],
    ['Demultiplexer', 'Waits for readiness and reports the ready set: a bitmask set by ISRs, or `poll()`.'],
    ['Event handler', 'Interface with one `handleEvent()` per source; drains what is available.'],
    ['Reactor', 'Registers handlers, waits on the demultiplexer, dispatches the ready ones.']
  ],
  pros: [
    'One thread, one stack, and no locking between handlers.',
    'Handlers are decoupled from waiting and from each other.',
    'Readiness flags coalesce, so a burst of interrupts costs one handler call.',
    'The same structure works on bare metal (bitmask) and Linux (`poll`, `epoll`).'
  ],
  cons: [
    'A slow handler delays all others; handlers must never block.',
    'Coalesced readiness means each handler must drain everything available, not just one item.',
    'Priorities are limited to the order in which ready sources are checked.'
  ],
  related: ['event-loop', 'observer', 'deferred-interrupt', 'polling-vs-interrupt', 'chain-of-responsibility'],
  keywords: ['reactor', 'dispatcher', 'demultiplex', 'select', 'poll', 'epoll', 'ready', 'io', 'handler', 'event loop', 'non blocking', 'linux'],
  embedded: {
    useCases: [
      {
        title: 'Gateway firmware',
        text: 'A gateway services a cellular modem UART, an RS-485 bus and a CAN controller from one loop, each with its own handler.'
      },
      {
        title: 'Embedded Linux daemons',
        text: 'A daemon waits on a serial port, a TCP socket and a `timerfd` with `poll()`, and dispatches whichever is readable.'
      },
      {
        title: 'Network stacks without an RTOS',
        text: 'lwIP in raw mode: the Ethernet ISR marks the interface ready, and the reactor runs the input handler and the stack timers from the main loop.'
      }
    ],
    notes: [
      'Readiness is a level, not a count: when a handler runs, it must consume everything available (drain the FIFO or ring), or data waits until the next interrupt.',
      'Check sources in priority order; the lowest bit can be the most urgent source.',
      'On Cortex-M0, `std::atomic` read-modify-write is not lock-free; use a short critical section, as the C version does.',
      'Mask interrupts, check the ready set, then sleep with WFI, so a source that becomes ready at the last moment still wakes the loop.'
    ]
  },
  cStyle: 'In C the handlers are structs that start with a function pointer, registered in an array indexed by source. ISRs set a bit in a `volatile` ready mask inside a short critical section, and the loop takes the whole mask at once. On embedded Linux, `poll()` on an array of `struct pollfd` is the demultiplexer.',
  templates: {
    cpp: String.raw`
// Reactor - generic template (C++17, ISR-set ready flags, one dispatch loop, no heap)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port: interrupt masking and sleep for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
inline void waitForInterrupt() { /* __WFI(); */ }
}  // namespace port

// ---- Event sources, one bit each; lower bit = checked first ----
enum Source : std::uint8_t { kUartRx, kSpiDone, kTimer, kButton, kSourceCount };

// ---- Handler interface ----
class EventHandler {
public:
    virtual void handleEvent() = 0;   // runs in the reactor's thread; must not block
protected:
    ~EventHandler() = default;
};

// ---- Demultiplexer: ISRs mark sources ready, the reactor takes them all at once ----
class ReadySet {
public:
    void signal(Source s) { bits_.fetch_or(1u << s, std::memory_order_release); }
    std::uint32_t takeAll() { return bits_.exchange(0, std::memory_order_acquire); }
    bool any() const { return bits_.load(std::memory_order_relaxed) != 0; }

private:
    std::atomic<std::uint32_t> bits_{0};
};

// ---- Reactor ----
class Reactor {
public:
    bool registerHandler(Source s, EventHandler& h) {
        if (s >= kSourceCount) return false;
        handlers_[s] = &h;
        return true;
    }
    void removeHandler(Source s) {
        if (s < kSourceCount) handlers_[s] = nullptr;
    }

    void notify(Source s) { ready_.signal(s); }      // ISR-safe

    // Dispatch every source that is ready now. Returns how many handlers ran.
    std::size_t handleEvents() {
        const std::uint32_t ready = ready_.takeAll();
        std::size_t ran = 0;
        for (std::uint8_t s = 0; s < kSourceCount; ++s) {
            if ((ready & (1u << s)) != 0 && handlers_[s] != nullptr) {
                handlers_[s]->handleEvent();
                ++ran;
            }
        }
        return ran;
    }

    [[noreturn]] void run() {
        for (;;) {
            const std::uint32_t m = port::irqSave();     // check and sleep without a race
            if (!ready_.any()) port::waitForInterrupt();
            port::irqRestore(m);
            handleEvents();
        }
    }

private:
    EventHandler* handlers_[kSourceCount] = {};
    ReadySet ready_;
};

static Reactor reactor;

// ---- Concrete handlers ----
class UartReader final : public EventHandler {
public:
    void handleEvent() override {
        // Readiness is coalesced: drain everything that arrived, not just one byte.
        std::uint8_t byte = 0;
        while (rxFifoPop(byte)) ++bytes_;            // feed the protocol parser here
    }
    std::uint32_t bytes() const { return bytes_; }

private:
    static bool rxFifoPop(std::uint8_t&) { return false; /* pop from the RX ring the ISR fills */ }
    std::uint32_t bytes_ = 0;
};

class TickHandler final : public EventHandler {
public:
    void handleEvent() override { ++ticks_; /* run software timers */ }
    std::uint32_t ticks() const { return ticks_; }

private:
    std::uint32_t ticks_ = 0;
};

static UartReader uartReader;
static TickHandler tickHandler;

// ---- ISRs only acknowledge the hardware and mark their source ready ----
extern "C" void USART1_IRQHandler() { /* move bytes into the RX ring */ reactor.notify(kUartRx); }
extern "C" void SysTick_Handler() { reactor.notify(kTimer); }

// ---- Example usage: the end of main() ----
void runApplication() {
    reactor.registerHandler(kUartRx, uartReader);
    reactor.registerHandler(kTimer, tickHandler);
    reactor.run();
}
`,
    c: String.raw`
/* Reactor in C: ISRs set ready bits, one loop dispatches to registered handlers */
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking and sleep for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }
static inline void wait_for_interrupt(void) { /* __WFI(); */ }

/* ---- Event sources, one bit each; lower bit = checked first ---- */
typedef enum { SRC_UART_RX, SRC_SPI_DONE, SRC_TIMER, SRC_BUTTON, SRC_COUNT } source_t;

/* ---- Handler "interface": concrete handlers embed this first ---- */
typedef struct event_handler event_handler_t;
struct event_handler {
    void (*handle_event)(event_handler_t *self);    /* must not block */
};

/* ---- Demultiplexer and reactor ---- */
static event_handler_t *handlers[SRC_COUNT];
static volatile uint32_t ready_bits;

void reactor_register(source_t src, event_handler_t *h)
{
    if ((unsigned)src < SRC_COUNT) {
        handlers[src] = h;
    }
}

/* ISR-safe. The critical section protects against a higher-priority ISR doing the same. */
void reactor_notify(source_t src)
{
    uint32_t s = irq_save();
    ready_bits |= 1uL << src;
    irq_restore(s);
}

/* Dispatch every source that is ready now. Returns how many handlers ran. */
unsigned reactor_handle_events(void)
{
    uint32_t ready;
    unsigned ran = 0u;
    unsigned src;
    uint32_t s = irq_save();
    ready = ready_bits;
    ready_bits = 0u;
    irq_restore(s);

    for (src = 0u; src < SRC_COUNT; src++) {
        if ((ready & (1uL << src)) != 0u && handlers[src] != NULL) {
            handlers[src]->handle_event(handlers[src]);
            ran++;
        }
    }
    return ran;
}

void reactor_run(void)
{
    for (;;) {
        uint32_t s = irq_save();                    /* check and sleep without a race */
        if (ready_bits == 0u) {
            wait_for_interrupt();
        }
        irq_restore(s);
        (void)reactor_handle_events();
    }
}

/* ---- Concrete handlers ---- */
typedef struct {
    event_handler_t base;                           /* must be first */
    uint32_t bytes;
} uart_reader_t;

typedef struct {
    event_handler_t base;                           /* must be first */
    uint32_t ticks;
} tick_handler_t;

static int rx_fifo_pop(uint8_t *byte) { (void)byte; return 0; /* pop from the RX ring the ISR fills */ }

static void uart_reader_handle(event_handler_t *self)
{
    uart_reader_t *me = (uart_reader_t *)self;
    uint8_t byte;
    /* Readiness is coalesced: drain everything that arrived, not just one byte. */
    while (rx_fifo_pop(&byte)) {
        me->bytes++;                                /* feed the protocol parser here */
    }
}

static void tick_handle(event_handler_t *self)
{
    tick_handler_t *me = (tick_handler_t *)self;
    me->ticks++;                                    /* run software timers */
}

static uart_reader_t uart_reader = { { uart_reader_handle }, 0u };
static tick_handler_t tick_handler = { { tick_handle }, 0u };

/* ---- ISRs only acknowledge the hardware and mark their source ready ---- */
void USART1_IRQHandler(void) { /* move bytes into the RX ring */ reactor_notify(SRC_UART_RX); }
void SysTick_Handler(void) { reactor_notify(SRC_TIMER); }

/* ---- Example usage: the end of main() ----
 * On embedded Linux the demultiplexer is poll(): fill a struct pollfd per source,
 * call poll(fds, n, -1), and call the handler of each fd whose revents is set. */
void run_application(void)
{
    reactor_register(SRC_UART_RX, &uart_reader.base);
    reactor_register(SRC_TIMER, &tick_handler.base);
    reactor_run();
}
`
  }
});
