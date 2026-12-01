DP.registerPattern({
  id: 'watchdog',
  name: 'Watchdog and heartbeat',
  category: 'embedded',
  group: 'reliability',
  aka: ['Task watchdog', 'Heartbeat monitor', 'Software watchdog'],
  intent: 'Feed the hardware watchdog only when every monitored task has proved it is still making progress, so that a hung task, not just a hung CPU, leads to a controlled reset, and record which task it was.',
  problem: 'A hardware watchdog kicked from a timer interrupt or an idle hook keeps getting fed while the control task is stuck on a semaphore or in an endless retry loop. The device looks alive but does nothing useful, and nobody knows why after a reset.',
  solution: 'Each monitored task increments its own heartbeat counter once per loop iteration, after doing real work. A supervisor running at a fixed period checks every counter: one that has not moved within its task\'s deadline marks that task as hung. Only when all tasks are alive does the supervisor kick the hardware watchdog. When one is not, it records the task ID in RAM that survives reset, optionally puts the outputs in a safe state, and stops kicking so the hardware resets the MCU.',
  applicability: [
    'The firmware has several tasks or loops, and any one of them can hang.',
    'The device must recover by itself in the field, unattended.',
    'Field resets need a cause so that hangs can be fixed.',
    'Safety or availability requirements call for independent supervision.'
  ],
  participants: [
    ['Hardware watchdog', 'Independent timer that resets the MCU unless it is kicked in time.'],
    ['Heartbeat', 'A counter per task, incremented only by that task after real work.'],
    ['Supervisor', 'Periodically checks every heartbeat against its deadline and kicks only if all are alive.'],
    ['Reset record', 'Cause and task ID kept in non-initialized RAM, read at the next boot.']
  ],
  pros: [
    'Detects hung tasks, not just a stopped CPU.',
    'Each task can have its own deadline.',
    'The reset cause and culprit survive the reset and can be logged or reported.',
    'Single-writer counters need no locks.'
  ],
  cons: [
    'Deadlines must account for the slowest legitimate path (flash erase, long transfers).',
    'A task that is alive but producing wrong results still passes.',
    'The supervisor itself must be simple and well tested.'
  ],
  related: ['safe-state', 'cyclic-executive', 'retry-backoff', 'active-object'],
  keywords: ['watchdog', 'wdt', 'iwdg', 'heartbeat', 'hang', 'deadlock', 'supervisor', 'reset', 'kick', 'feed', 'liveness', 'noinit', 'reset cause'],
  embedded: {
    useCases: [
      {
        title: 'RTOS task supervision',
        text: 'The control, comms and storage tasks each check in; the supervisor kicks the IWDG only when all three made progress within their deadlines.'
      },
      {
        title: 'Remote and unattended devices',
        text: 'A sensor node on a pole or a meter in a basement recovers by itself from a stuck modem driver, and reports the hung task at the next connection.'
      },
      {
        title: 'Safety supervision',
        text: 'A missed control-loop deadline puts the outputs in their safe state before the watchdog reset, and the event is logged for the safety case.'
      }
    ],
    notes: [
      'Never kick the hardware watchdog from a timer ISR or an idle hook: interrupts keep running while tasks are stuck.',
      'Start the hardware watchdog early in boot, and on MCUs where it can be locked on (option bytes), do so in production.',
      'Keep the reset record in a `.noinit` RAM section with a magic number, and also read the MCU\'s reset-cause register at boot.',
      'Suspend supervision explicitly around known long operations (a full flash erase) instead of raising every deadline.'
    ]
  },
  cStyle: 'In C the supervisor is a static array of `{deadline, last_seen, silent_ms}` entries plus a `volatile` heartbeat counter per task, and the reset record is a struct placed with `__attribute__((section(".noinit")))`. The hardware watchdog calls are two short port functions.',
  templates: {
    cpp: String.raw`
// Watchdog and heartbeat - generic template (C++17, task heartbeats gate the hardware watchdog)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port: hardware watchdog for your target (host stubs here) ----
namespace port {
inline void hwWatchdogStart(std::uint32_t timeoutMs) { (void)timeoutMs; /* IWDG: key, prescaler, reload */ }
inline void hwWatchdogKick() { /* IWDG->KR = 0xAAAA; */ }
}  // namespace port

// Survives the watchdog reset: on the target add __attribute__((section(".noinit"))).
struct ResetRecord {
    std::uint32_t magic;
    std::uint8_t taskId;
    std::uint32_t uptimeMs;
};
constexpr std::uint32_t kResetMagic = 0x57444F47u;      // "WDOG"
static ResetRecord resetRecord;

template <std::size_t MaxTasks>
class TaskWatchdog {
public:
    using TaskId = std::uint8_t;
    static constexpr TaskId kNone = 0xFF;

    // During init: register each monitored task with its deadline.
    TaskId add(std::uint32_t deadlineMs) {
        if (count_ == MaxTasks) return kNone;
        tasks_[count_].deadlineMs = deadlineMs;
        return static_cast<TaskId>(count_++);
    }

    // Each task calls this once per loop, after doing real work. One writer per counter: no lock.
    void checkIn(TaskId id) {
        if (id >= count_) return;
        std::atomic<std::uint32_t>& beats = tasks_[id].beats;
        beats.store(beats.load(std::memory_order_relaxed) + 1, std::memory_order_relaxed);
    }

    // The supervisor calls this every periodMs, from a task (never from a timer ISR).
    // Kicks the hardware watchdog only if every task is alive; otherwise returns the hung task.
    TaskId supervise(std::uint32_t periodMs, std::uint32_t uptimeMs) {
        for (std::size_t i = 0; i < count_; ++i) {
            Task& t = tasks_[i];
            const std::uint32_t beats = t.beats.load(std::memory_order_relaxed);
            if (beats != t.lastSeen) {
                t.lastSeen = beats;
                t.silentMs = 0;
                continue;
            }
            t.silentMs += periodMs;
            if (t.silentMs > t.deadlineMs) {
                if (!tripped_) {
                    tripped_ = true;                     // latched: never kick again
                    resetRecord = ResetRecord{kResetMagic, static_cast<std::uint8_t>(i), uptimeMs};
                    // optionally: enter the safe state here, then let the hardware reset the MCU
                }
                return static_cast<TaskId>(i);
            }
        }
        if (!tripped_) port::hwWatchdogKick();
        return kNone;
    }

private:
    struct Task {
        std::atomic<std::uint32_t> beats{0};
        std::uint32_t lastSeen = 0;
        std::uint32_t silentMs = 0;
        std::uint32_t deadlineMs = 0;
    };

    Task tasks_[MaxTasks];
    std::size_t count_ = 0;
    bool tripped_ = false;
};

// At boot: did our supervisor cause the last reset? Clears the record after reading it.
bool takeWatchdogResetRecord(ResetRecord& out) {
    if (resetRecord.magic != kResetMagic) return false;
    out = resetRecord;
    resetRecord.magic = 0;
    return true;
}

// ---- Example: two tasks with different deadlines, supervised every 10 ms ----
static TaskWatchdog<4> watchdog;
static TaskWatchdog<4>::TaskId controlId = TaskWatchdog<4>::kNone;
static TaskWatchdog<4>::TaskId commsId = TaskWatchdog<4>::kNone;

void initWatchdog() {
    ResetRecord last{};
    if (takeWatchdogResetRecord(last)) {
        // log: "task last.taskId hung at last.uptimeMs"
    }
    controlId = watchdog.add(50);        // the 1 kHz control loop must check in every 50 ms
    commsId = watchdog.add(2000);        // the modem task may legitimately block for 2 s
    port::hwWatchdogStart(100);          // longer than the supervisor period, with margin
}

void controlLoopIteration() {
    // ... read sensors, run the control law, write actuators ...
    watchdog.checkIn(controlId);
}

void commsLoopIteration() {
    // ... service the modem ...
    watchdog.checkIn(commsId);
}

// ---- Example usage: the supervisor, from a 10 ms periodic task ----
void supervisorTick(std::uint32_t uptimeMs) {
    watchdog.supervise(10, uptimeMs);
}
`,
    c: String.raw`
/* Watchdog and heartbeat in C: task heartbeats gate the hardware watchdog */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: hardware watchdog for your target (host stubs here) ---- */
static void hw_watchdog_start(uint32_t timeout_ms) { (void)timeout_ms; /* IWDG: key, prescaler, reload */ }
static void hw_watchdog_kick(void) { /* IWDG->KR = 0xAAAA; */ }

/* Survives the watchdog reset: on the target add __attribute__((section(".noinit"))). */
typedef struct {
    uint32_t magic;
    uint8_t task_id;
    uint32_t uptime_ms;
} reset_record_t;

#define RESET_MAGIC 0x57444F47uL        /* "WDOG" */
static reset_record_t reset_record;

/* ---- Supervisor ---- */
#define WDT_MAX_TASKS 4u
#define WDT_NONE      0xFFu

typedef struct {
    volatile uint32_t beats;            /* written only by the task itself */
    uint32_t last_seen;
    uint32_t silent_ms;
    uint32_t deadline_ms;
} wdt_task_t;

static wdt_task_t wdt_tasks[WDT_MAX_TASKS];
static uint8_t wdt_count;
static bool wdt_tripped;

/* During init: register each monitored task with its deadline. */
uint8_t wdt_add(uint32_t deadline_ms)
{
    if (wdt_count == WDT_MAX_TASKS) {
        return WDT_NONE;
    }
    wdt_tasks[wdt_count].deadline_ms = deadline_ms;
    return wdt_count++;
}

/* Each task calls this once per loop, after doing real work. One writer per counter: no lock. */
void wdt_check_in(uint8_t id)
{
    if (id < wdt_count) {
        wdt_tasks[id].beats = wdt_tasks[id].beats + 1u;
    }
}

/* The supervisor calls this every period_ms, from a task (never from a timer ISR).
 * Kicks the hardware watchdog only if every task is alive; otherwise returns the hung task. */
uint8_t wdt_supervise(uint32_t period_ms, uint32_t uptime_ms)
{
    uint8_t i;
    for (i = 0u; i < wdt_count; i++) {
        wdt_task_t *t = &wdt_tasks[i];
        uint32_t beats = t->beats;
        if (beats != t->last_seen) {
            t->last_seen = beats;
            t->silent_ms = 0u;
            continue;
        }
        t->silent_ms += period_ms;
        if (t->silent_ms > t->deadline_ms) {
            if (!wdt_tripped) {
                wdt_tripped = true;     /* latched: never kick again */
                reset_record.magic = RESET_MAGIC;
                reset_record.task_id = i;
                reset_record.uptime_ms = uptime_ms;
                /* optionally: enter the safe state here, then let the hardware reset the MCU */
            }
            return i;
        }
    }
    if (!wdt_tripped) {
        hw_watchdog_kick();
    }
    return WDT_NONE;
}

/* At boot: did our supervisor cause the last reset? Clears the record after reading it. */
bool wdt_take_reset_record(reset_record_t *out)
{
    if (reset_record.magic != RESET_MAGIC) {
        return false;
    }
    *out = reset_record;
    reset_record.magic = 0u;
    return true;
}

/* ---- Example: two tasks with different deadlines, supervised every 10 ms ---- */
static uint8_t control_id = WDT_NONE;
static uint8_t comms_id = WDT_NONE;

void watchdog_init(void)
{
    reset_record_t last;
    if (wdt_take_reset_record(&last)) {
        /* log: "task last.task_id hung at last.uptime_ms" */
    }
    control_id = wdt_add(50u);          /* the 1 kHz control loop must check in every 50 ms */
    comms_id = wdt_add(2000u);          /* the modem task may legitimately block for 2 s */
    hw_watchdog_start(100u);            /* longer than the supervisor period, with margin */
}

void control_loop_iteration(void)
{
    /* ... read sensors, run the control law, write actuators ... */
    wdt_check_in(control_id);
}

void comms_loop_iteration(void)
{
    /* ... service the modem ... */
    wdt_check_in(comms_id);
}

/* ---- Example usage: the supervisor, from a 10 ms periodic task ---- */
void supervisor_tick(uint32_t uptime_ms)
{
    (void)wdt_supervise(10u, uptime_ms);
}
`
  }
});
