DP.registerPattern({
  id: 'cyclic-executive',
  name: 'Cyclic executive',
  category: 'embedded',
  group: 'events',
  aka: ['Time-triggered scheduler', 'Static cyclic schedule', 'Major and minor frames'],
  intent: 'Run periodic tasks from a fixed, precomputed timetable: a timer tick starts each minor frame, a static table says which tasks run in that frame, and the table repeats every major cycle, so the timing of every task is known before the code ever runs.',
  problem: 'A control loop must run at exactly 1 kHz, filters at 250 Hz and the display at 25 Hz, with no jitter and with timing that can be proven for a certification. An RTOS adds preemption, priorities and shared-resource locking that all need analysis, and a free-running super loop has no timing guarantee at all.',
  solution: 'Choose a minor frame equal to the fastest period (here 1 ms) and a major cycle equal to the least common multiple of all periods. Write a table with one row per minor frame listing the tasks to run in it, spreading slower tasks over different frames to balance the load. A timer ISR only counts ticks; the main loop waits for the next tick, runs that frame\'s tasks to completion in order and moves to the next row. If a tick arrives before the frame has finished, that is an overrun, which is counted and handled as a fault.',
  applicability: [
    'All work is periodic or can be polled periodically, with known periods.',
    'Timing must be deterministic and analyzable, as in avionics, automotive or medical devices.',
    'The system is small enough that a table can be built and checked by hand or by a script.',
    'An RTOS is not wanted: too large, too hard to certify, or simply not needed.'
  ],
  participants: [
    ['Tick source', 'A hardware timer whose ISR marks the start of each minor frame.'],
    ['Schedule table', 'A `const` table of frames, each listing the tasks to run.'],
    ['Executive', 'Waits for the tick, runs the current frame, detects overruns, advances.'],
    ['Tasks', 'Short run-to-completion functions with a known worst-case execution time.']
  ],
  pros: [
    'Fully deterministic: every task\'s start time and period are fixed by the table.',
    'No preemption between tasks, so no locks are needed between them.',
    'Simple to analyze and certify: the schedule is data that can be checked.',
    'Tiny: a table, a counter and a loop.'
  ],
  cons: [
    'Inflexible: changing one task\'s rate or duration means rebuilding the table.',
    'Long tasks must be split by hand to fit into frames.',
    'Sporadic events wait until the next frame that polls them.'
  ],
  related: ['event-loop', 'watchdog', 'active-object', 'command'],
  keywords: ['cyclic executive', 'time triggered', 'scheduler', 'schedule table', 'minor frame', 'major cycle', 'periodic', 'deterministic', 'timer', 'tick', 'overrun', 'wcet', 'certification', 'no rtos'],
  embedded: {
    useCases: [
      {
        title: 'Control loops',
        text: 'Motor control or flight control reads sensors and runs the control law every 1 ms frame, while estimation, telemetry and logging rotate through slower frames.'
      },
      {
        title: 'Safety-certified controllers',
        text: 'DO-178C or IEC 61508 projects use a static schedule so that timing can be proven by analysis instead of by testing alone.'
      },
      {
        title: 'Small appliances',
        text: 'A 2 ms tick drives key scanning, display multiplexing, temperature control and a buzzer, all from one table and with no RTOS.'
      }
    ],
    notes: [
      'Measure each task\'s worst-case execution time with the cycle counter and keep every frame well under the frame length (50 to 70 percent is a common budget).',
      'Treat an overrun as a fault: count it, report it to the safety manager, and let the watchdog catch a frame that never finishes.',
      'Keep the timer ISR to counting ticks; all work runs in the main loop.',
      'Generate the table and a load report from a list of tasks, periods and execution times with a small script, rather than editing it by hand.'
    ]
  },
  cStyle: 'This is plain C: an array of task function pointers per frame, a `static const` table of frames, a `volatile` tick counter incremented by the timer ISR, and a `for (;;)` loop in `main()` that runs one frame per tick.',
  templates: {
    cpp: String.raw`
// Cyclic executive - generic template (C++17, static frame table driven by a timer tick, no RTOS)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
inline void waitForInterrupt() { /* __WFI(); */ }
inline std::uint32_t cycleCounter() { return 0; /* DWT->CYCCNT */ }
}  // namespace port

using Task = void (*)();

constexpr std::size_t kMaxTasksPerFrame = 4;
struct Frame {
    Task tasks[kMaxTasksPerFrame];     // run in order; nullptr = empty slot
};

class CyclicExecutive {
public:
    CyclicExecutive(const Frame* schedule, std::size_t frameCount)
        : schedule_(schedule), frameCount_(frameCount) {}

    // From the timer ISR, once per minor frame. The ISR is the only writer of ticks_.
    void onTick() { ticks_.store(ticks_.load(std::memory_order_relaxed) + 1, std::memory_order_release); }

    // Main loop: wait for the next tick, run one frame, detect overruns.
    void runFrame() {
        for (;;) {
            const std::uint32_t s = port::irqSave();         // check and sleep without a race
            const bool due = ticks_.load(std::memory_order_acquire) != consumed_;
            if (!due) port::waitForInterrupt();
            port::irqRestore(s);
            if (due) break;
        }
        ++consumed_;

        const std::uint32_t start = port::cycleCounter();
        for (Task t : schedule_[frame_].tasks) {
            if (t != nullptr) t();
        }
        const std::uint32_t cycles = port::cycleCounter() - start;
        if (cycles > worstFrameCycles_) worstFrameCycles_ = cycles;
        frame_ = (frame_ + 1) % frameCount_;

        // More ticks arrived while the frame ran: it overran its slot. Count it and resynchronize.
        const std::uint32_t behind = ticks_.load(std::memory_order_acquire) - consumed_;
        if (behind != 0) {
            overruns_ += behind;
            consumed_ += behind;                          // report to the safety manager here
        }
    }

    std::uint32_t overruns() const { return overruns_; }
    std::uint32_t worstFrameCycles() const { return worstFrameCycles_; }

private:
    const Frame* schedule_;
    std::size_t frameCount_;
    std::size_t frame_ = 0;
    std::atomic<std::uint32_t> ticks_{0};
    std::uint32_t consumed_ = 0;
    std::uint32_t overruns_ = 0;
    std::uint32_t worstFrameCycles_ = 0;
};

// ---- Tasks: short, run to completion, with a measured worst-case time ----
static void readSensors()   { /* sample ADC, encoders */ }
static void controlLoop()   { /* run the control law, write PWM */ }
static void updateFilters() { /* slower estimation */ }
static void serviceComms()  { /* CAN or UART protocol */ }
static void updateDisplay() { /* refresh one display segment */ }
static void housekeeping()  { /* supervisor, watchdog check-in, logging */ }

// ---- The schedule: minor frame = 1 ms, major cycle = 4 frames ----
// readSensors and controlLoop run at 1 kHz; the others at 250 Hz, spread to balance the load.
static constexpr Frame kSchedule[] = {
    {{readSensors, controlLoop, updateFilters, nullptr}},
    {{readSensors, controlLoop, serviceComms,  nullptr}},
    {{readSensors, controlLoop, updateDisplay, nullptr}},
    {{readSensors, controlLoop, housekeeping,  nullptr}},
};

static CyclicExecutive executive(kSchedule, sizeof kSchedule / sizeof kSchedule[0]);

extern "C" void SysTick_Handler() { executive.onTick(); }   // configured for 1 ms

// ---- Example usage: the end of main() ----
[[noreturn]] void runSchedule() {
    for (;;) executive.runFrame();
}
`,
    c: String.raw`
/* Cyclic executive in C: a const frame table, a tick from a timer ISR, one frame per tick */
#include <stddef.h>
#include <stdint.h>

/* ---- Port (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }
static inline void wait_for_interrupt(void) { /* __WFI(); */ }
static inline uint32_t cycle_counter(void) { return 0u; /* DWT->CYCCNT */ }

typedef void (*task_fn)(void);

#define MAX_TASKS_PER_FRAME 4u

typedef struct {
    task_fn tasks[MAX_TASKS_PER_FRAME];     /* run in order; NULL = empty slot */
} frame_t;

/* ---- Tasks: short, run to completion, with a measured worst-case time ---- */
static void read_sensors(void)   { /* sample ADC, encoders */ }
static void control_loop(void)   { /* run the control law, write PWM */ }
static void update_filters(void) { /* slower estimation */ }
static void service_comms(void)  { /* CAN or UART protocol */ }
static void update_display(void) { /* refresh one display segment */ }
static void housekeeping(void)   { /* supervisor, watchdog check-in, logging */ }

/* ---- The schedule: minor frame = 1 ms, major cycle = 4 frames ----
 * read_sensors and control_loop run at 1 kHz; the others at 250 Hz, spread to balance the load. */
static const frame_t schedule[] = {
    { { read_sensors, control_loop, update_filters, NULL } },
    { { read_sensors, control_loop, service_comms,  NULL } },
    { { read_sensors, control_loop, update_display, NULL } },
    { { read_sensors, control_loop, housekeeping,   NULL } },
};
#define FRAME_COUNT (sizeof schedule / sizeof schedule[0])

/* ---- Executive ---- */
static volatile uint32_t ticks;         /* written only by the timer ISR */
static uint32_t consumed;
static size_t frame_index;
static uint32_t overruns;
static uint32_t worst_frame_cycles;

void SysTick_Handler(void)              /* configured for 1 ms */
{
    ticks = ticks + 1u;
}

/* Main loop: wait for the next tick, run one frame, detect overruns. */
void executive_run_frame(void)
{
    uint32_t start;
    uint32_t cycles;
    uint32_t behind;
    size_t i;

    for (;;) {
        int due;
        uint32_t s = irq_save();        /* check and sleep without a race */
        due = ticks != consumed;
        if (!due) {
            wait_for_interrupt();
        }
        irq_restore(s);
        if (due) {
            break;
        }
    }
    consumed++;

    start = cycle_counter();
    for (i = 0; i < MAX_TASKS_PER_FRAME; i++) {
        task_fn t = schedule[frame_index].tasks[i];
        if (t != NULL) {
            t();
        }
    }
    cycles = cycle_counter() - start;
    if (cycles > worst_frame_cycles) {
        worst_frame_cycles = cycles;
    }
    frame_index = (frame_index + 1u) % FRAME_COUNT;

    /* More ticks arrived while the frame ran: it overran its slot. Count it and resynchronize. */
    behind = ticks - consumed;
    if (behind != 0u) {
        overruns += behind;
        consumed += behind;             /* report to the safety manager here */
    }
}

/* ---- Example usage: the end of main() ---- */
void run_schedule(void)
{
    for (;;) {
        executive_run_frame();
    }
}
`
  }
});
