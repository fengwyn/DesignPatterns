DP.registerPattern({
  id: 'polling-vs-interrupt',
  name: 'Polling vs. interrupt strategy',
  category: 'embedded',
  group: 'hardware',
  aka: ['I/O strategy policy', 'Policy-based driver', 'Polled or interrupt-driven I/O'],
  intent: 'Write a driver\'s logic once and make the I/O mechanism (busy-wait polling, interrupt-driven, or DMA) a compile-time choice, so each build or each instance uses the mechanism that fits its latency, CPU and power budget at no runtime cost.',
  problem: 'The same UART is used for a debug console, which must work in a fault handler with interrupts off, and for a modem link, which must not burn CPU waiting for bytes. Teams end up with two copied drivers, or with one driver full of runtime flags that cost cycles and are never exercised in one of their branches.',
  solution: 'Separate what the driver does (write a buffer, read what arrived) from how bytes move (wait on a status flag, or queue them for an ISR). Each mechanism is a small policy with the same operations: `init`, `put`, `get` and `onInterrupt`. The driver is a template over the policy (C++), or calls the policy through a constant that the compiler folds (C). Choosing a policy is a type alias or a configuration macro, and the unused mechanism costs nothing.',
  applicability: [
    'A peripheral is used in different ways in different products, builds or instances.',
    'Some code paths cannot use interrupts: boot, fault handlers, a panic logger.',
    'Throughput or power needs interrupts or DMA elsewhere.',
    'Virtual calls or runtime flags in the I/O path are too expensive.'
  ],
  participants: [
    ['Driver', 'The mechanism-independent logic: buffers, framing, API.'],
    ['Polling policy', 'Waits on the status flag, with a bounded spin count.'],
    ['Interrupt policy', 'Queues data in ring buffers and lets the ISR move it to and from the hardware.'],
    ['Selection', 'A type alias or configuration constant that picks the policy at compile time.']
  ],
  pros: [
    'One driver, several mechanisms: fixes go into one place.',
    'Zero runtime cost: no virtual calls, no flags, the unused policy is not linked.',
    'A polled instance keeps working when interrupts are disabled, which is ideal for fault logging.',
    'New mechanisms (DMA, adaptive) are new policies, with no change to the driver.'
  ],
  cons: [
    'The choice is fixed at build time; switching at runtime needs a Strategy instead.',
    'Templates (or macros in C) make compiler errors and code size harder to read.',
    'Each policy still needs its own tests.'
  ],
  related: ['strategy', 'hardware-proxy', 'bridge', 'template-method', 'ring-buffer'],
  keywords: ['polling', 'interrupt', 'dma', 'policy', 'compile time', 'template', 'strategy', 'uart', 'driver', 'busy wait', 'napi', 'latency', 'throughput'],
  embedded: {
    useCases: [
      {
        title: 'Debug console and data link on the same driver',
        text: 'A polled UART for `printf` that works in HardFault handlers and before the scheduler starts, and an interrupt-driven UART for the modem.'
      },
      {
        title: 'Bootloader and application',
        text: 'The bootloader builds the flash and serial drivers with polling to stay tiny and interrupt-free; the application builds the same drivers with interrupts or DMA.'
      },
      {
        title: 'Adaptive I/O under load',
        text: 'A network driver takes an interrupt for the first packet, then polls while traffic is heavy and re-enables the interrupt when idle, like Linux NAPI.'
      }
    ],
    notes: [
      'Always bound polling loops with a spin or time limit, so dead hardware returns an error instead of hanging the system.',
      'In the interrupt policy, enabling the TX interrupt is a read-modify-write that races with the ISR; do it inside a critical section.',
      'Polling is often the right choice when the expected wait is shorter than the interrupt entry and exit overhead.',
      'Check that the unused policy really disappears: look for its symbols in the map file.'
    ]
  },
  cStyle: 'C has no templates, so the common forms are link-time selection (two `.c` files implement the same `uart_io_*` functions and the build picks one), `#if` blocks, or an `inline` function that takes the mode as a constant so the compiler drops the unused branch. The last one is shown below because it keeps both strategies compiled and checked.',
  templates: {
    cpp: String.raw`
// Polling vs. interrupt strategy - generic template (C++17, I/O mechanism as a compile-time policy)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port: interrupt masking for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
}  // namespace port

// ---- Register map of a generic UART (match your reference manual) ----
struct UartRegs {
    volatile std::uint32_t STATUS;
    volatile std::uint32_t DATA;
    volatile std::uint32_t CTRL;
};
constexpr std::uint32_t kTxEmpty = 1u << 7;   // STATUS
constexpr std::uint32_t kRxReady = 1u << 5;   // STATUS
constexpr std::uint32_t kTxIrqEn = 1u << 7;   // CTRL
constexpr std::uint32_t kRxIrqEn = 1u << 5;   // CTRL

// Minimal single-producer / single-consumer byte ring for the interrupt policy (see Ring buffer).
template <std::size_t N>
class ByteRing {
    static_assert((N & (N - 1)) == 0, "N must be a power of two");
public:
    bool push(std::uint8_t b) {
        const std::size_t h = head_.load(std::memory_order_relaxed);
        if (h - tail_.load(std::memory_order_acquire) == N) return false;
        buf_[h & (N - 1)] = b;
        head_.store(h + 1, std::memory_order_release);
        return true;
    }
    bool pop(std::uint8_t& b) {
        const std::size_t t = tail_.load(std::memory_order_relaxed);
        if (head_.load(std::memory_order_acquire) == t) return false;
        b = buf_[t & (N - 1)];
        tail_.store(t + 1, std::memory_order_release);
        return true;
    }
private:
    std::uint8_t buf_[N] = {};
    std::atomic<std::size_t> head_{0};
    std::atomic<std::size_t> tail_{0};
};

// ---- Policy 1: polling. No ISR; works with interrupts disabled; the CPU waits ----
class PolledIo {
public:
    static constexpr std::uint32_t kSpinLimit = 100000;     // never hang on dead hardware

    explicit PolledIo(UartRegs& regs) : regs_(regs) {}
    void init() { regs_.CTRL = regs_.CTRL & ~(kTxIrqEn | kRxIrqEn); }

    bool put(std::uint8_t byte) {
        for (std::uint32_t spins = 0; (regs_.STATUS & kTxEmpty) == 0; ++spins) {
            if (spins == kSpinLimit) return false;
        }
        regs_.DATA = byte;
        return true;
    }
    bool get(std::uint8_t& byte) {
        if ((regs_.STATUS & kRxReady) == 0) return false;
        byte = static_cast<std::uint8_t>(regs_.DATA);
        return true;
    }
    void onInterrupt() {}                                    // polling needs no ISR

private:
    UartRegs& regs_;
};

// ---- Policy 2: interrupt-driven. Calls return at once; the ISR moves the bytes ----
class InterruptIo {
public:
    explicit InterruptIo(UartRegs& regs) : regs_(regs) {}
    void init() { regs_.CTRL = regs_.CTRL | kRxIrqEn; }

    bool put(std::uint8_t byte) {
        if (!tx_.push(byte)) return false;                   // full: the caller retries or drops
        const std::uint32_t s = port::irqSave();             // CTRL is also changed by the ISR
        regs_.CTRL = regs_.CTRL | kTxIrqEn;
        port::irqRestore(s);
        return true;
    }
    bool get(std::uint8_t& byte) { return rx_.pop(byte); }

    void onInterrupt() {
        if ((regs_.STATUS & kRxReady) != 0) rx_.push(static_cast<std::uint8_t>(regs_.DATA));
        if ((regs_.STATUS & kTxEmpty) != 0 && (regs_.CTRL & kTxIrqEn) != 0) {
            std::uint8_t b = 0;
            if (tx_.pop(b)) regs_.DATA = b;
            else regs_.CTRL = regs_.CTRL & ~kTxIrqEn;        // queue empty: stop TX interrupts
        }
    }

private:
    UartRegs& regs_;
    ByteRing<64> tx_;
    ByteRing<64> rx_;
};

// ---- The driver: written once, parameterized by the policy ----
template <typename Io>
class Uart {
public:
    explicit Uart(UartRegs& regs) : io_(regs) {}
    void init() { io_.init(); }

    std::size_t write(const std::uint8_t* data, std::size_t n) {
        std::size_t i = 0;
        while (i < n && io_.put(data[i])) ++i;
        return i;
    }
    std::size_t read(std::uint8_t* out, std::size_t max) {
        std::size_t i = 0;
        while (i < max && io_.get(out[i])) ++i;
        return i;
    }
    void irqHandler() { io_.onInterrupt(); }

private:
    Io io_;
};

// ---- Selection: per instance, at compile time, no runtime cost ----
static UartRegs uart1Regs{};                  // on the target: the real USART1 and USART2 blocks
static UartRegs uart2Regs{};
static Uart<PolledIo> debugUart(uart1Regs);       // works in fault handlers and before the scheduler
static Uart<InterruptIo> modemUart(uart2Regs);    // CPU stays free while bytes move

extern "C" void USART2_IRQHandler() { modemUart.irqHandler(); }

// ---- Example usage ----
void exampleUsage() {
    debugUart.init();
    modemUart.init();
    static const std::uint8_t kAt[] = {'A', 'T', '\r'};
    modemUart.write(kAt, sizeof kAt);       // returns at once; the ISR sends the bytes
    std::uint8_t reply[16];
    modemUart.read(reply, sizeof reply);    // whatever the ISR has received so far
}
`,
    c: String.raw`
/* Polling vs. interrupt strategy in C: both strategies compiled, the choice is a constant per instance */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }

/* ---- Register map of a generic UART (match your reference manual) ---- */
typedef struct {
    volatile uint32_t STATUS;
    volatile uint32_t DATA;
    volatile uint32_t CTRL;
} uart_regs_t;

#define UART_TX_EMPTY  (1uL << 7)   /* STATUS */
#define UART_RX_READY  (1uL << 5)   /* STATUS */
#define UART_TX_IRQ_EN (1uL << 7)   /* CTRL */
#define UART_RX_IRQ_EN (1uL << 5)   /* CTRL */

#define UART_RING      64u          /* power of two */
#define UART_SPIN_MAX  100000uL     /* never hang on dead hardware */

typedef enum { UART_MODE_POLLED, UART_MODE_IRQ } uart_mode_t;

typedef struct {
    uint8_t buf[UART_RING];
    volatile uint16_t head;         /* producer only */
    volatile uint16_t tail;         /* consumer only */
} byte_ring_t;

typedef struct {
    uart_regs_t *regs;
    byte_ring_t tx;                 /* used by the interrupt strategy only */
    byte_ring_t rx;
} uart_t;

static bool ring_push(byte_ring_t *r, uint8_t b)
{
    if ((uint16_t)(r->head - r->tail) == UART_RING) {
        return false;
    }
    r->buf[r->head & (UART_RING - 1u)] = b;
    __sync_synchronize();
    r->head = (uint16_t)(r->head + 1u);
    return true;
}

static bool ring_pop(byte_ring_t *r, uint8_t *b)
{
    if (r->head == r->tail) {
        return false;
    }
    __sync_synchronize();
    *b = r->buf[r->tail & (UART_RING - 1u)];
    __sync_synchronize();
    r->tail = (uint16_t)(r->tail + 1u);
    return true;
}

/* ---- Strategy 1: polling ---- */
static bool polled_put(uart_t *u, uint8_t byte)
{
    uint32_t spins = 0u;
    while ((u->regs->STATUS & UART_TX_EMPTY) == 0u) {
        if (++spins == UART_SPIN_MAX) {
            return false;
        }
    }
    u->regs->DATA = byte;
    return true;
}

static bool polled_get(uart_t *u, uint8_t *byte)
{
    if ((u->regs->STATUS & UART_RX_READY) == 0u) {
        return false;
    }
    *byte = (uint8_t)u->regs->DATA;
    return true;
}

/* ---- Strategy 2: interrupt-driven ---- */
static bool irq_put(uart_t *u, uint8_t byte)
{
    uint32_t s;
    if (!ring_push(&u->tx, byte)) {
        return false;
    }
    s = irq_save();                 /* CTRL is also changed by the ISR */
    u->regs->CTRL = u->regs->CTRL | UART_TX_IRQ_EN;
    irq_restore(s);
    return true;
}

static bool irq_get(uart_t *u, uint8_t *byte)
{
    return ring_pop(&u->rx, byte);
}

void uart_irq_handler(uart_t *u)
{
    if ((u->regs->STATUS & UART_RX_READY) != 0u) {
        (void)ring_push(&u->rx, (uint8_t)u->regs->DATA);
    }
    if ((u->regs->STATUS & UART_TX_EMPTY) != 0u && (u->regs->CTRL & UART_TX_IRQ_EN) != 0u) {
        uint8_t b;
        if (ring_pop(&u->tx, &b)) {
            u->regs->DATA = b;
        } else {
            u->regs->CTRL = u->regs->CTRL & ~UART_TX_IRQ_EN;   /* queue empty: stop TX interrupts */
        }
    }
}

/* ---- The driver: written once. 'mode' is a constant at every call site, so the
 *      compiler keeps only one strategy in each caller. ---- */
static inline void uart_init(uart_t *u, uart_regs_t *regs, uart_mode_t mode)
{
    u->regs = regs;
    u->tx.head = u->tx.tail = 0u;
    u->rx.head = u->rx.tail = 0u;
    regs->CTRL = mode == UART_MODE_IRQ ? (regs->CTRL | UART_RX_IRQ_EN)
                                       : (regs->CTRL & ~(UART_TX_IRQ_EN | UART_RX_IRQ_EN));
}

static inline size_t uart_write(uart_t *u, uart_mode_t mode, const uint8_t *data, size_t n)
{
    size_t i = 0;
    while (i < n && (mode == UART_MODE_IRQ ? irq_put(u, data[i]) : polled_put(u, data[i]))) {
        i++;
    }
    return i;
}

static inline size_t uart_read(uart_t *u, uart_mode_t mode, uint8_t *out, size_t max)
{
    size_t i = 0;
    while (i < max && (mode == UART_MODE_IRQ ? irq_get(u, &out[i]) : polled_get(u, &out[i]))) {
        i++;
    }
    return i;
}

/* ---- Selection: one constant per instance (or per build, from a config header) ---- */
#define DEBUG_UART_MODE UART_MODE_POLLED    /* works in fault handlers and before the scheduler */
#define MODEM_UART_MODE UART_MODE_IRQ       /* CPU stays free while bytes move */

static uart_regs_t uart1_regs;              /* on the target: the real USART1 and USART2 blocks */
static uart_regs_t uart2_regs;
static uart_t debug_uart;
static uart_t modem_uart;

void USART2_IRQHandler(void) { uart_irq_handler(&modem_uart); }

size_t debug_write(const uint8_t *d, size_t n) { return uart_write(&debug_uart, DEBUG_UART_MODE, d, n); }
size_t modem_write(const uint8_t *d, size_t n) { return uart_write(&modem_uart, MODEM_UART_MODE, d, n); }
size_t modem_read(uint8_t *d, size_t n) { return uart_read(&modem_uart, MODEM_UART_MODE, d, n); }
size_t debug_read(uint8_t *d, size_t n) { return uart_read(&debug_uart, DEBUG_UART_MODE, d, n); }

/* ---- Example usage ---- */
void example_usage(void)
{
    static const uint8_t at[] = { 'A', 'T', '\r' };
    uint8_t reply[16];
    uart_init(&debug_uart, &uart1_regs, DEBUG_UART_MODE);
    uart_init(&modem_uart, &uart2_regs, MODEM_UART_MODE);
    (void)modem_write(at, sizeof at);       /* returns at once; the ISR sends the bytes */
    (void)modem_read(reply, sizeof reply);  /* whatever the ISR has received so far */
}
`
  }
});
