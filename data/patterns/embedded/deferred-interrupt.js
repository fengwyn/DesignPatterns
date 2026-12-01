DP.registerPattern({
  id: 'deferred-interrupt',
  name: 'Deferred interrupt',
  category: 'embedded',
  group: 'concurrency',
  aka: ['Top half / bottom half', 'Deferred procedure call', 'ISR deferral'],
  intent: 'Split interrupt handling in two: a minimal top half in the ISR that acknowledges the hardware and captures what cannot wait, and a bottom half in a task or the main loop that does the rest.',
  problem: 'An interrupt handler that reads a sensor over I2C, parses a frame or updates a display runs for hundreds of microseconds. Meanwhile every lower-priority interrupt is delayed, latency becomes unpredictable, and the handler cannot call blocking or non-reentrant functions anyway.',
  solution: 'In the ISR, do only what must happen now: clear the interrupt source, read data that would otherwise be lost (a status register, a FIFO, a timestamp), store it, and mark the work pending. Then wake the bottom half: give an RTOS task notification, or let the main loop see the pending flag. The bottom half runs in normal context, where it can take its time, use drivers and block if it needs to.',
  applicability: [
    'An interrupt triggers work that is long, blocking or uses non-ISR-safe APIs.',
    'Interrupt latency for other sources must stay small and predictable.',
    'An RTOS forbids most of its API in ISRs, or the work needs a mutex.',
    'Several interrupts of the same kind may merge into one round of processing.'
  ],
  participants: [
    ['Top half (ISR)', 'Acknowledges the hardware, captures volatile data, marks work pending, wakes the bottom half.'],
    ['Pending set', 'Records which work is pending; ISR-safe, and coalesces repeated requests.'],
    ['Bottom half', 'Task or main-loop code that performs the work in normal context.'],
    ['Captured data', 'Timestamps, status or buffer indexes the ISR stores for the bottom half.']
  ],
  pros: [
    'ISRs are a few instructions long, so latency and jitter for all interrupts drop.',
    'The real work can use drivers, mutexes and blocking calls.',
    'Repeated interrupts coalesce into one bottom-half run, which bounds the load.',
    'The bottom half can be prioritized like any other task.'
  ],
  cons: [
    'Added latency between the interrupt and the processing.',
    'Data must be handed over safely between the two halves.',
    'Coalescing loses the count of interrupts unless it is recorded separately.'
  ],
  related: ['ring-buffer', 'event-loop', 'command', 'reactor', 'active-object'],
  keywords: ['deferred', 'top half', 'bottom half', 'isr', 'interrupt', 'dpc', 'tasklet', 'workqueue', 'task notification', 'latency', 'data ready', 'freertos'],
  embedded: {
    useCases: [
      {
        title: 'Sensor data-ready pins',
        text: 'An IMU raises a data-ready interrupt; the ISR timestamps it and wakes a task that reads the samples over I2C or SPI, which cannot happen inside the ISR.'
      },
      {
        title: 'Communication controllers',
        text: 'A CAN or Ethernet ISR copies the frame out of the hardware mailbox and frees it, and the protocol stack processes the frame in its task.'
      },
      {
        title: 'Inputs with timestamps',
        text: 'A GPIO edge ISR captures the cycle counter for an accurate timestamp, and the bottom half debounces, measures and reports.'
      }
    ],
    notes: [
      'In FreeRTOS, wake the bottom half with `vTaskNotifyGiveFromISR()` and `portYIELD_FROM_ISR()`, and wait with `ulTaskNotifyTake()`. Zephyr has `k_work_submit()`, Linux has threaded IRQs and workqueues.',
      'Capture anything time-critical in the top half: a timestamp taken in the bottom half is late by the scheduling delay.',
      'A pending bit coalesces: if counting matters, also count interrupts in the ISR, or push each event into a ring buffer.',
      'Clear the interrupt source in the top half, or a level-triggered interrupt fires again immediately.'
    ]
  },
  cStyle: 'In C the pending set is a `volatile` bitmask that ISRs set inside a short critical section, with one handler function pointer per bit. Under an RTOS the same split uses a task notification or a binary semaphore given from the ISR.',
  templates: {
    cpp: String.raw`
// Deferred interrupt (top half / bottom half) - generic template (C++17, no heap)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port: hooks for your RTOS or bare-metal loop (host stubs here) ----
namespace port {
// RTOS: vTaskNotifyGiveFromISR(bottomHalfTask, &woken); portYIELD_FROM_ISR(woken);
inline void wakeBottomHalf() {}
// RTOS: ulTaskNotifyTake(pdTRUE, portMAX_DELAY);  bare metal: mask, check, __WFI(), unmask
inline void waitForWork() {}
inline std::uint32_t cycleCounter() { return 0; /* DWT->CYCCNT */ }
}  // namespace port

// ---- Deferred work: ISRs mark work pending, the bottom half runs it ----
enum Work : std::uint8_t { kImuDataReady, kButtonEdge, kWorkCount };

using WorkFn = void (*)();

class DeferredWork {
public:
    void bind(Work w, WorkFn fn) { handlers_[w] = fn; }

    // Top half (ISR): constant time, never blocks. Returns false if the work was already
    // pending, which means the bottom half is behind and the two requests merge.
    bool schedule(Work w) {
        const std::uint32_t bit = 1u << w;
        const std::uint32_t before = pending_.fetch_or(bit, std::memory_order_release);
        if ((before & bit) != 0) {
            merged_.fetch_add(1, std::memory_order_relaxed);
            return false;
        }
        return true;
    }

    // Bottom half (task or main loop): runs each pending item once. Returns how many ran.
    std::size_t runPending() {
        const std::uint32_t work = pending_.exchange(0, std::memory_order_acquire);
        std::size_t ran = 0;
        for (std::uint8_t w = 0; w < kWorkCount; ++w) {
            if ((work & (1u << w)) != 0 && handlers_[w] != nullptr) {
                handlers_[w]();
                ++ran;
            }
        }
        return ran;
    }

    bool anyPending() const { return pending_.load(std::memory_order_relaxed) != 0; }
    std::uint32_t merged() const { return merged_.load(std::memory_order_relaxed); }

private:
    WorkFn handlers_[kWorkCount] = {};
    std::atomic<std::uint32_t> pending_{0};
    std::atomic<std::uint32_t> merged_{0};
};

static DeferredWork deferred;

// ---- Data the top halves capture for the bottom halves ----
static std::atomic<std::uint32_t> imuReadyAt{0};
static std::atomic<std::uint32_t> buttonEdgeAt{0};

// ---- Top halves: acknowledge, capture, schedule, wake. Nothing else. ----
extern "C" void EXTI1_IRQHandler() {             // IMU data-ready pin
    /* clear the EXTI pending bit */
    imuReadyAt.store(port::cycleCounter(), std::memory_order_relaxed);
    deferred.schedule(kImuDataReady);              // release: publishes the timestamp
    port::wakeBottomHalf();
}

extern "C" void EXTI0_IRQHandler() {             // button pin
    /* clear the EXTI pending bit */
    buttonEdgeAt.store(port::cycleCounter(), std::memory_order_relaxed);
    deferred.schedule(kButtonEdge);
    port::wakeBottomHalf();
}

// ---- Bottom halves: the real work, in normal context ----
static void readImu() {
    const std::uint32_t t = imuReadyAt.load(std::memory_order_relaxed);
    (void)t;    // burst-read the samples over SPI or I2C (may block), stamp them with t, publish
}

static void handleButtonEdge() {
    const std::uint32_t t = buttonEdgeAt.load(std::memory_order_relaxed);
    (void)t;    // debounce with the captured time, then post a "pressed" event
}

void initDeferredWork() {
    deferred.bind(kImuDataReady, readImu);
    deferred.bind(kButtonEdge, handleButtonEdge);
}

// ---- Example usage: the bottom-half task (or call runPending() from the main loop) ----
[[noreturn]] void bottomHalfTask() {
    for (;;) {
        port::waitForWork();
        deferred.runPending();
    }
}
`,
    c: String.raw`
/* Deferred interrupt in C: ISRs set pending bits, a task or main loop runs the work */
#include <stddef.h>
#include <stdint.h>

/* ---- Port: hooks for your RTOS or bare-metal loop (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }
/* RTOS: vTaskNotifyGiveFromISR(bottom_half_task, &woken); portYIELD_FROM_ISR(woken); */
static inline void wake_bottom_half(void) { }
/* RTOS: ulTaskNotifyTake(pdTRUE, portMAX_DELAY);  bare metal: mask, check, __WFI(), unmask */
static inline void wait_for_work(void) { }
static inline uint32_t cycle_counter(void) { return 0u; /* DWT->CYCCNT */ }

/* ---- Deferred work: ISRs mark work pending, the bottom half runs it ---- */
typedef enum { WORK_IMU_DATA_READY, WORK_BUTTON_EDGE, WORK_COUNT } work_t;
typedef void (*work_fn)(void);

static work_fn work_handlers[WORK_COUNT];
static volatile uint32_t work_pending;
static volatile uint32_t work_merged;

void deferred_bind(work_t w, work_fn fn)
{
    work_handlers[w] = fn;
}

/* Top half (ISR): constant time. Returns 0 if the work was already pending (merged). */
int deferred_schedule(work_t w)
{
    int fresh;
    uint32_t bit = 1uL << w;
    uint32_t s = irq_save();
    fresh = (work_pending & bit) == 0u;
    work_pending |= bit;
    if (!fresh) {
        work_merged++;
    }
    irq_restore(s);
    return fresh;
}

/* Bottom half (task or main loop): runs each pending item once. Returns how many ran. */
unsigned deferred_run_pending(void)
{
    uint32_t work;
    unsigned ran = 0u;
    unsigned w;
    uint32_t s = irq_save();
    work = work_pending;
    work_pending = 0u;
    irq_restore(s);

    for (w = 0u; w < WORK_COUNT; w++) {
        if ((work & (1uL << w)) != 0u && work_handlers[w] != NULL) {
            work_handlers[w]();
            ran++;
        }
    }
    return ran;
}

/* ---- Data the top halves capture for the bottom halves ---- */
static volatile uint32_t imu_ready_at;
static volatile uint32_t button_edge_at;

/* ---- Top halves: acknowledge, capture, schedule, wake. Nothing else. ---- */
void EXTI1_IRQHandler(void)                     /* IMU data-ready pin */
{
    /* clear the EXTI pending bit */
    imu_ready_at = cycle_counter();
    (void)deferred_schedule(WORK_IMU_DATA_READY);
    wake_bottom_half();
}

void EXTI0_IRQHandler(void)                     /* button pin */
{
    /* clear the EXTI pending bit */
    button_edge_at = cycle_counter();
    (void)deferred_schedule(WORK_BUTTON_EDGE);
    wake_bottom_half();
}

/* ---- Bottom halves: the real work, in normal context ---- */
static void read_imu(void)
{
    uint32_t t = imu_ready_at;
    (void)t;    /* burst-read the samples over SPI or I2C (may block), stamp them with t, publish */
}

static void handle_button_edge(void)
{
    uint32_t t = button_edge_at;
    (void)t;    /* debounce with the captured time, then post a "pressed" event */
}

void deferred_init(void)
{
    deferred_bind(WORK_IMU_DATA_READY, read_imu);
    deferred_bind(WORK_BUTTON_EDGE, handle_button_edge);
}

/* ---- Example usage: the bottom-half task (or call deferred_run_pending() from the main loop) ---- */
void bottom_half_task(void)
{
    for (;;) {
        wait_for_work();
        (void)deferred_run_pending();
    }
}
`
  }
});
