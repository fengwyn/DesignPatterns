DP.registerPattern({
  id: 'ring-buffer',
  name: 'Ring buffer (producer-consumer)',
  category: 'embedded',
  group: 'concurrency',
  aka: ['Circular buffer', 'SPSC queue', 'Lock-free FIFO'],
  intent: 'Pass a stream of items from one producer to one consumer through a fixed circular array, where each side owns one index, so neither side needs a lock or has to disable interrupts.',
  problem: 'A UART interrupt receives bytes faster than the task can parse them, or an ADC ISR produces samples that a filter task consumes. Sharing a buffer with a mutex is impossible from an ISR, and disabling interrupts around every access adds latency and jitter.',
  solution: 'Use a power-of-two array with two free-running indexes: the producer only writes `head`, the consumer only writes `tail`. The producer stores the item and then advances `head` with release ordering; the consumer reads `head` with acquire ordering, takes the item and advances `tail`. Because each index has exactly one writer and is read and written atomically, no lock is needed. Full and empty are `head - tail == N` and `head == tail`.',
  applicability: [
    'Exactly one producer and one consumer, for example an ISR and a task, or two cores.',
    'Data arrives as a stream of bytes, samples or small messages.',
    'Interrupt latency matters, so the ISR must not wait for locks or for the consumer.',
    'Bursts are bounded and the buffer can be sized for the worst one.'
  ],
  participants: [
    ['Buffer', 'Fixed power-of-two array of items.'],
    ['Producer', 'Writes an item, then advances `head`. Owns `head`.'],
    ['Consumer', 'Reads an item, then advances `tail`. Owns `tail`.'],
    ['Overrun counter', 'Counts items dropped because the buffer was full.']
  ],
  pros: [
    'Lock-free and wait-free: the ISR never blocks and never masks interrupts.',
    'Constant time push and pop, fixed memory, no heap.',
    'Power-of-two size makes wrap-around a mask instead of a division.',
    'Bulk reads let the consumer drain a burst in one call.'
  ],
  cons: [
    'Only for one producer and one consumer; more of either needs a lock or a different design.',
    'Correctness depends on memory ordering and on index loads and stores being atomic on the target.',
    'Fixed capacity: when the consumer falls behind, data is dropped and must be counted.'
  ],
  related: ['deferred-interrupt', 'double-buffering', 'critical-section', 'iterator'],
  keywords: ['ring buffer', 'circular buffer', 'fifo', 'queue', 'spsc', 'lock free', 'producer', 'consumer', 'uart', 'isr', 'stream', 'head', 'tail', 'atomic'],
  embedded: {
    useCases: [
      {
        title: 'UART receive and transmit',
        text: 'The RX interrupt pushes each byte and the protocol task pops them; for transmit, the task pushes and the TX-empty interrupt pops.'
      },
      {
        title: 'Sample streams',
        text: 'An ADC or I2S interrupt pushes samples and a DSP task consumes them in blocks; the overrun counter shows when processing cannot keep up.'
      },
      {
        title: 'Inter-core mailboxes',
        text: 'On a dual-core MCU, one core produces log records or commands into a ring in shared RAM and the other consumes them, with no hardware semaphore needed.'
      }
    ],
    notes: [
      'Each index must be loaded and stored atomically: 32-bit on Cortex-M is fine, but on 8-bit AVR use 8-bit indexes or mask interrupts around the load.',
      'Order matters: write the slot before publishing `head`, and read the slot before releasing `tail`. On a single-core Cortex-M a compiler barrier is enough; across cores use `__DMB()`.',
      'With free-running indexes, keep the difference in the index type: in C, cast `(rb_index_t)(head - tail)` because of integer promotion.',
      'Record the maximum fill level during testing and size the buffer from it, with margin.'
    ]
  },
  cStyle: 'In C the ring is a struct with a byte array and two `volatile` indexes, and a barrier macro enforces ordering (C11 `<stdatomic.h>` can replace both where the toolchain supports it). This is one of the most common data structures in C firmware.',
  templates: {
    cpp: String.raw`
// Ring buffer, single producer / single consumer - generic template (C++17, lock-free, no heap)
#include <atomic>
#include <cstddef>
#include <cstdint>

// One producer (e.g. an ISR) and one consumer (e.g. a task). No locks, no masking interrupts.
template <typename T, std::size_t N>
class SpscRing {
    static_assert(N >= 2 && (N & (N - 1)) == 0, "N must be a power of two");

public:
    // ---- Producer side only ----
    bool push(const T& item) {
        const std::size_t head = head_.load(std::memory_order_relaxed);
        const std::size_t tail = tail_.load(std::memory_order_acquire);
        if (head - tail == N) {                               // full
            overruns_.store(overruns_.load(std::memory_order_relaxed) + 1, std::memory_order_relaxed);
            return false;
        }
        buf_[head & (N - 1)] = item;
        head_.store(head + 1, std::memory_order_release);    // publish the item
        return true;
    }

    // ---- Consumer side only ----
    bool pop(T& out) {
        const std::size_t tail = tail_.load(std::memory_order_relaxed);
        const std::size_t head = head_.load(std::memory_order_acquire);
        if (head == tail) return false;                       // empty
        out = buf_[tail & (N - 1)];
        tail_.store(tail + 1, std::memory_order_release);    // hand the slot back
        return true;
    }

    // Drain up to 'max' items in one call. Returns how many were copied.
    std::size_t read(T* out, std::size_t max) {
        std::size_t n = 0;
        while (n < max && pop(out[n])) ++n;
        return n;
    }

    // ---- Either side ----
    std::size_t size() const {
        return head_.load(std::memory_order_acquire) - tail_.load(std::memory_order_acquire);
    }
    bool empty() const { return size() == 0; }
    static constexpr std::size_t capacity() { return N; }
    std::uint32_t overruns() const { return overruns_.load(std::memory_order_relaxed); }

private:
    T buf_[N] = {};
    std::atomic<std::size_t> head_{0};          // written by the producer only
    std::atomic<std::size_t> tail_{0};          // written by the consumer only
    std::atomic<std::uint32_t> overruns_{0};    // written by the producer only
};

// ---- Example: UART receive ----
static SpscRing<std::uint8_t, 64> uartRx;

extern "C" void USART1_IRQHandler() {
    const std::uint8_t byte = 0;     // = USART1->DR (reading it clears the interrupt)
    uartRx.push(byte);               // never blocks; a full ring counts an overrun
}

// ---- Example usage: in the protocol task or main loop ----
std::size_t pollUart() {
    std::uint8_t chunk[16];
    const std::size_t n = uartRx.read(chunk, sizeof chunk);
    for (std::size_t i = 0; i < n; ++i) {
        // parser.feed(chunk[i]);
    }
    return n;
}
`,
    c: String.raw`
/* Ring buffer in C: single producer / single consumer, lock-free, byte FIFO */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define RB_SIZE 64u                     /* must be a power of two */

/* The index type must be loaded and stored atomically on your MCU:
 * uint16_t or uint32_t on 32-bit MCUs, uint8_t (and RB_SIZE <= 128) on 8-bit AVR. */
typedef uint16_t rb_index_t;

/* Ordering barrier. Single-core Cortex-M: a compiler barrier, __asm__ volatile("" ::: "memory").
 * Producer and consumer on different cores: __DMB(). */
#define RB_BARRIER() __sync_synchronize()

typedef struct {
    uint8_t buf[RB_SIZE];
    volatile rb_index_t head;           /* written by the producer only */
    volatile rb_index_t tail;           /* written by the consumer only */
    volatile uint32_t overruns;         /* written by the producer only */
} ring_t;

void rb_init(ring_t *rb)
{
    rb->head = 0u;
    rb->tail = 0u;
    rb->overruns = 0u;
}

/* ---- Producer side only ---- */
bool rb_push(ring_t *rb, uint8_t byte)
{
    rb_index_t head = rb->head;
    if ((rb_index_t)(head - rb->tail) == RB_SIZE) {     /* full */
        rb->overruns++;
        return false;
    }
    rb->buf[head & (RB_SIZE - 1u)] = byte;
    RB_BARRIER();                       /* the byte is stored before head moves */
    rb->head = (rb_index_t)(head + 1u);
    return true;
}

/* ---- Consumer side only ---- */
bool rb_pop(ring_t *rb, uint8_t *byte)
{
    rb_index_t tail = rb->tail;
    if (rb->head == tail) {             /* empty */
        return false;
    }
    RB_BARRIER();                       /* see head before reading the slot */
    *byte = rb->buf[tail & (RB_SIZE - 1u)];
    RB_BARRIER();                       /* finish reading before handing the slot back */
    rb->tail = (rb_index_t)(tail + 1u);
    return true;
}

/* Drain up to 'max' bytes in one call. Returns how many were copied. */
size_t rb_read(ring_t *rb, uint8_t *out, size_t max)
{
    size_t n = 0;
    while (n < max && rb_pop(rb, &out[n])) {
        n++;
    }
    return n;
}

/* ---- Either side ---- */
size_t rb_count(const ring_t *rb)
{
    return (rb_index_t)(rb->head - rb->tail);
}

/* ---- Example: UART receive ---- */
static ring_t uart_rx;

void USART1_IRQHandler(void)
{
    uint8_t byte = 0u;                  /* = USART1->DR (reading it clears the interrupt) */
    (void)rb_push(&uart_rx, byte);      /* never blocks; a full ring counts an overrun */
}

/* ---- Example usage: in the protocol task or main loop ---- */
size_t poll_uart(void)
{
    uint8_t chunk[16];
    size_t i;
    size_t n = rb_read(&uart_rx, chunk, sizeof chunk);
    for (i = 0; i < n; i++) {
        /* parser_feed(chunk[i]); */
    }
    return n;
}
`
  }
});
