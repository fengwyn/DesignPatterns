DP.registerPattern({
  id: 'command',
  name: 'Command',
  category: 'behavioral',
  aka: ['Action', 'Transaction'],
  intent: 'Encapsulate a request as an object, so you can parameterize clients with different requests, queue or log requests, and support undoable operations.',
  problem: 'You need to separate when and where an action is triggered from what it does: buttons mapped to configurable actions, work deferred from an interrupt to a task, operations scheduled for later, or actions that must be undone or replayed.',
  solution: 'Wrap each action in a command object with an `execute()` method, and optionally `undo()`, that knows its receiver and parameters. Invokers store, queue, schedule or log commands without knowing what they do.',
  applicability: [
    'You want to parameterize objects with an action to perform.',
    'Requests must be queued, scheduled or executed at a different time or in a different context.',
    'You need undo, redo, or a log of operations to replay.',
    'You want to build high-level operations out of primitive ones (macros).'
  ],
  participants: [
    ['Command', 'Declares the execute interface.'],
    ['ConcreteCommand', 'Binds a receiver to an action and its parameters.'],
    ['Receiver', 'Knows how to perform the actual work.'],
    ['Invoker', 'Asks commands to execute; may queue or record them.'],
    ['Client', 'Creates commands and sets their receivers.']
  ],
  pros: [
    'The invoker is decoupled from the receiver.',
    'Queueing, scheduling and logging come almost for free.',
    'Undo and redo are straightforward.',
    'Commands combine into macro commands (with Composite).'
  ],
  cons: [
    'Many small classes.',
    'The lifetime of queued commands has to be managed.'
  ],
  related: ['composite', 'memento', 'prototype', 'chain-of-responsibility', 'observer', 'active-object', 'event-loop'],
  keywords: ['action', 'queue', 'undo', 'redo', 'isr', 'defer', 'event queue', 'scheduler', 'macro', 'dispatch table', 'opcode'],
  embedded: {
    useCases: [
      {
        title: 'Deferring work out of an ISR',
        text: 'An interrupt pushes a small command record into a lock-free queue; the main loop or an RTOS task executes it outside interrupt context.'
      },
      {
        title: 'Command protocols',
        text: 'Each serial, BLE or CAN command code maps to a command object with `execute(args)`, giving a clean dispatch table that is easy to unit-test.'
      },
      {
        title: 'Scheduled and recorded actions',
        text: 'A time-triggered scheduler holds commands to run at given ticks, and a test fixture or macro feature records and replays command sequences.'
      }
    ],
    notes: [
      'Queue commands by value as small POD structs so they can safely cross ISR and task boundaries without a heap.',
      'Keep `execute()` short and bounded if it runs inside a scheduler tick.',
      'An ISR-to-task queue must be single-producer/single-consumer or protected by a critical section.'
    ]
  },
  cStyle: 'In C, a command is a struct like `{ void (*execute)(void *ctx, uint32_t arg); void *ctx; uint32_t arg; }`, or an `{ opcode, args }` record dispatched through a function-pointer table. Most bare-metal event queues are command queues.',
  templates: {
    cpp: String.raw`
// Command - generic template (C++17, fixed-size queue, no heap)
#include <array>
#include <cstddef>
#include <cstdint>

// ---- Receiver: knows how to do the actual work ----
class Receiver {
public:
    void setLevel(std::uint8_t level) { level_ = level; }
    std::uint8_t level() const { return level_; }
private:
    std::uint8_t level_ = 0;
};

// ---- Command interface ----
class Command {
public:
    virtual ~Command() = default;
    virtual void execute() = 0;
    virtual void undo() {}                 // optional
};

// ---- Concrete command: binds a receiver and parameters ----
class SetLevelCommand final : public Command {
public:
    SetLevelCommand(Receiver& r, std::uint8_t level) : receiver_(r), level_(level) {}
    void execute() override { previous_ = receiver_.level(); receiver_.setLevel(level_); }
    void undo() override { receiver_.setLevel(previous_); }
private:
    Receiver& receiver_;
    std::uint8_t level_;
    std::uint8_t previous_ = 0;
};

// ---- Invoker: queues and runs commands without knowing what they do ----
// Single-context version. If an ISR submits, use separate head/tail indices
// (single producer, single consumer) or a critical section.
template <std::size_t N>
class Invoker {
public:
    bool submit(Command& cmd) {                 // e.g. from a button handler
        if (count_ == N) return false;
        queue_[(head_ + count_) % N] = &cmd;
        ++count_;
        return true;
    }

    void runPending() {                         // e.g. from the main loop
        while (count_ > 0) {
            Command* cmd = queue_[head_];
            head_ = (head_ + 1) % N;
            --count_;
            cmd->execute();
            last_ = cmd;
        }
    }

    void undoLast() {
        if (last_) { last_->undo(); last_ = nullptr; }
    }

private:
    std::array<Command*, N> queue_{};
    std::size_t head_ = 0;
    std::size_t count_ = 0;
    Command* last_ = nullptr;
};

// ---- Example usage ----
void exampleUsage() {
    static Receiver led;
    static SetLevelCommand dim(led, 10);
    static SetLevelCommand bright(led, 255);
    static Invoker<8> invoker;

    invoker.submit(dim);
    invoker.submit(bright);
    invoker.runPending();       // led.level() == 255
    invoker.undoLast();         // back to 10
}
`,
    c: String.raw`
/* Command in C: {function, context, argument} records in an ISR-safe ring buffer */
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    void (*execute)(void *ctx, uint32_t arg);
    void *ctx;
    uint32_t arg;
} command_t;

/* ---- Single-producer / single-consumer queue (one ISR -> main loop) ---- */
#define CMD_QUEUE_LEN 8u                          /* must be a power of two */

static command_t s_queue[CMD_QUEUE_LEN];
static volatile uint8_t s_head;                   /* written only by the consumer */
static volatile uint8_t s_tail;                   /* written only by the producer */

bool command_post(command_t cmd)                  /* producer, e.g. an ISR */
{
    uint8_t next = (uint8_t)((s_tail + 1u) & (CMD_QUEUE_LEN - 1u));
    if (next == s_head) {
        return false;                             /* queue full */
    }
    s_queue[s_tail] = cmd;
    /* On cores that reorder stores, add a memory barrier here (e.g. __DMB()). */
    s_tail = next;                                /* publish after the write */
    return true;
}

void command_run_pending(void)                    /* consumer: main loop or task */
{
    while (s_head != s_tail) {
        command_t cmd = s_queue[s_head];
        s_head = (uint8_t)((s_head + 1u) & (CMD_QUEUE_LEN - 1u));
        cmd.execute(cmd.ctx, cmd.arg);
    }
}

/* ---- Receiver and a concrete command ---- */
typedef struct { uint32_t level; } led_t;

static void led_set_level(void *ctx, uint32_t level)
{
    ((led_t *)ctx)->level = level;
}

static led_t s_led;

void button_isr(void)
{
    command_t cmd = { led_set_level, &s_led, 255u };
    (void)command_post(cmd);                      /* the work runs later, outside the ISR */
}
`,
    python: String.raw`
# Command in Python: command objects with execute/undo, queued by an invoker
from __future__ import annotations

from abc import ABC, abstractmethod
from collections import deque


# ---- Receiver: knows how to do the actual work ----
class Receiver:
    def __init__(self) -> None:
        self.level = 0


# ---- Command interface ----
class Command(ABC):
    @abstractmethod
    def execute(self) -> None: ...

    def undo(self) -> None:                 # optional
        pass


# ---- Concrete command: binds a receiver and parameters ----
class SetLevelCommand(Command):
    def __init__(self, receiver: Receiver, level: int) -> None:
        self._receiver = receiver
        self._level = level
        self._previous = 0

    def execute(self) -> None:
        self._previous = self._receiver.level
        self._receiver.level = self._level

    def undo(self) -> None:
        self._receiver.level = self._previous


# ---- Invoker: queues and runs commands without knowing what they do ----
# Single-thread version. If another thread submits, use queue.Queue instead of deque.
# When undo is not needed, a command can be any callable, e.g. functools.partial(fn, arg).
class Invoker:
    def __init__(self, capacity: int = 8) -> None:
        self._queue: deque[Command] = deque()
        self._capacity = capacity
        self._history: list[Command] = []

    def submit(self, cmd: Command) -> bool:     # e.g. from a GUI button or a script
        if len(self._queue) >= self._capacity:
            return False
        self._queue.append(cmd)
        return True

    def run_pending(self) -> None:              # e.g. from the main loop
        while self._queue:
            cmd = self._queue.popleft()
            cmd.execute()
            self._history.append(cmd)

    def undo_last(self) -> bool:
        if not self._history:
            return False
        self._history.pop().undo()
        return True


# ---- Example usage ----
if __name__ == "__main__":
    led = Receiver()
    invoker = Invoker()

    invoker.submit(SetLevelCommand(led, 10))
    invoker.submit(SetLevelCommand(led, 255))
    invoker.run_pending()
    assert led.level == 255
    invoker.undo_last()                     # back to 10
    assert led.level == 10
`
  }
});
