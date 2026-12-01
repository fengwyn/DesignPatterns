DP.registerPattern({
  id: 'state',
  name: 'State',
  category: 'behavioral',
  aka: ['Objects for States'],
  intent: 'Allow an object to alter its behavior when its internal state changes. The object will appear to change its class.',
  problem: 'Behavior depends on a mode, and every method has grown a `switch (state)` with transitions scattered through the code: a connection that is idle, connecting, connected or in error; a charger; a motor controller; a protocol handshake.',
  solution: 'Represent each state as an object that implements a common interface for the events the context handles. The context delegates each event to its current state object, and states decide transitions by telling the context which state comes next. Entry and exit hooks hold the side effects.',
  applicability: [
    'An object\'s behavior depends on its state and must change at runtime.',
    'Operations contain large conditional statements that depend on the same state variable.',
    'You want transitions to be explicit and reviewable.'
  ],
  participants: [
    ['Context', 'Holds the current state and delegates events to it.'],
    ['State', 'Interface for the behavior associated with one state.'],
    ['ConcreteState', 'Implements the behavior and transitions of one state.']
  ],
  pros: [
    'State-specific behavior is localized.',
    'Transitions are explicit.',
    'New states are easy to add.',
    'Removes large conditional blocks.'
  ],
  cons: [
    'More classes; for two or three states a `switch` may be simpler.',
    'Concrete states know about each other.'
  ],
  related: ['flyweight', 'singleton', 'strategy', 'mediator', 'switch-fsm', 'table-fsm', 'hierarchical-state-machine'],
  keywords: ['state machine', 'fsm', 'mode', 'transition', 'lifecycle', 'protocol', 'handshake', 'charger', 'power mode'],
  embedded: {
    useCases: [
      {
        title: 'Protocol handling',
        text: 'USB enumeration, a bootloader handshake over CAN or Modbus, or a connection manager, where each state handles `onByte()` and `onTimeout()` differently.'
      },
      {
        title: 'Power and device lifecycle',
        text: 'Off, Booting, Active, Sleep and Fault, with entry and exit actions such as enabling clocks or saving context.'
      },
      {
        title: 'Control modes',
        text: 'A battery charger (pre-charge, constant current, constant voltage, done, fault) or a motor (idle, ramp-up, run, brake), each with its own control law.'
      }
    ],
    notes: [
      'State objects are usually stateless, so make them `static const` instances; a transition is then just a pointer assignment, with no allocation.',
      'Put hardware side effects in `onEnter()` and `onExit()`.',
      'Feed events through a queue so transitions never happen re-entrantly inside an ISR.'
    ]
  },
  cStyle: 'In C, the classic forms are a `switch` on a state enum, a function pointer to the current state\'s handler, or a state-transition table. The function-pointer form is the direct translation of this pattern.',
  templates: {
    cpp: String.raw`
// State - generic template (C++17, stateless state objects, no heap)
#include <cstdint>

enum class Event : std::uint8_t { Start, Stop, Fault, Timeout };

class Context;

// ---- State interface: one handler for events, plus optional entry/exit actions ----
class State {
public:
    virtual ~State() = default;
    virtual void onEnter(Context&) const {}
    virtual void onExit(Context&) const {}
    virtual void handle(Context& ctx, Event e) const = 0;
    virtual const char* name() const = 0;
};

// ---- Context: delegates every event to the current state ----
class Context {
public:
    explicit Context(const State& initial) : state_(&initial) { state_->onEnter(*this); }

    void dispatch(Event e) { state_->handle(*this, e); }

    void transitionTo(const State& next) {
        state_->onExit(*this);
        state_ = &next;
        state_->onEnter(*this);
    }

    const State& state() const { return *state_; }

    std::uint32_t retries = 0;           // data the states share

private:
    const State* state_;
};

// ---- Concrete states (declared first, because they refer to each other) ----
class Idle final : public State {
public:
    void handle(Context& ctx, Event e) const override;
    const char* name() const override { return "Idle"; }
};

class Running final : public State {
public:
    void onEnter(Context& ctx) const override { ctx.retries = 0; /* start the hardware */ }
    void onExit(Context&) const override { /* stop the hardware */ }
    void handle(Context& ctx, Event e) const override;
    const char* name() const override { return "Running"; }
};

class Faulted final : public State {
public:
    void handle(Context& ctx, Event e) const override;
    const char* name() const override { return "Faulted"; }
};

// One shared instance of each state.
static const Idle kIdle{};
static const Running kRunning{};
static const Faulted kFaulted{};

void Idle::handle(Context& ctx, Event e) const {
    if (e == Event::Start) ctx.transitionTo(kRunning);
}

void Running::handle(Context& ctx, Event e) const {
    switch (e) {
        case Event::Stop:    ctx.transitionTo(kIdle); break;
        case Event::Fault:   ctx.transitionTo(kFaulted); break;
        case Event::Timeout: if (++ctx.retries > 3) ctx.transitionTo(kFaulted); break;
        default: break;
    }
}

void Faulted::handle(Context& ctx, Event e) const {
    if (e == Event::Stop) ctx.transitionTo(kIdle);       // acknowledge and reset
}

// ---- Example usage ----
void exampleUsage() {
    Context machine(kIdle);
    machine.dispatch(Event::Start);      // Idle -> Running
    machine.dispatch(Event::Fault);      // Running -> Faulted
    machine.dispatch(Event::Stop);       // Faulted -> Idle
}
`,
    c: String.raw`
/* State in C: the current state is a pointer to that state's event handler */
#include <stdint.h>

typedef enum { EV_START, EV_STOP, EV_FAULT, EV_TIMEOUT } event_t;

typedef struct state_machine state_machine_t;
typedef void (*state_fn)(state_machine_t *sm, event_t ev);

struct state_machine {
    state_fn state;
    uint32_t retries;
};

static void state_idle(state_machine_t *sm, event_t ev);
static void state_running(state_machine_t *sm, event_t ev);
static void state_faulted(state_machine_t *sm, event_t ev);

static void transition(state_machine_t *sm, state_fn next)
{
    /* exit actions for sm->state go here */
    sm->state = next;
    if (next == state_running) {
        sm->retries = 0u;                     /* entry action */
    }
}

static void state_idle(state_machine_t *sm, event_t ev)
{
    if (ev == EV_START) {
        transition(sm, state_running);
    }
}

static void state_running(state_machine_t *sm, event_t ev)
{
    switch (ev) {
    case EV_STOP:
        transition(sm, state_idle);
        break;
    case EV_FAULT:
        transition(sm, state_faulted);
        break;
    case EV_TIMEOUT:
        if (++sm->retries > 3u) {
            transition(sm, state_faulted);
        }
        break;
    default:
        break;
    }
}

static void state_faulted(state_machine_t *sm, event_t ev)
{
    if (ev == EV_STOP) {
        transition(sm, state_idle);           /* acknowledge and reset */
    }
}

/* ---- Public API ---- */
void sm_init(state_machine_t *sm)
{
    sm->state = state_idle;
    sm->retries = 0u;
}

void sm_dispatch(state_machine_t *sm, event_t ev)    /* call from a task, not an ISR */
{
    sm->state(sm, ev);
}
`,
    python: String.raw`
# State in Python: one class per state; the context delegates every event to the current one
from __future__ import annotations

from abc import ABC, abstractmethod
from enum import Enum, auto


class Event(Enum):
    START = auto()
    STOP = auto()
    FAULT = auto()
    TIMEOUT = auto()


# ---- State interface: one handler for events, plus optional entry/exit actions ----
class State(ABC):
    def on_enter(self, ctx: Context) -> None:
        pass

    def on_exit(self, ctx: Context) -> None:
        pass

    @abstractmethod
    def handle(self, ctx: Context, event: Event) -> None: ...

    @property
    def name(self) -> str:
        return type(self).__name__


# ---- Context: delegates every event to the current state ----
class Context:
    def __init__(self, initial: State) -> None:
        self.retries = 0                    # data the states share
        self._state = initial
        self._state.on_enter(self)

    @property
    def state(self) -> State:
        return self._state

    def dispatch(self, event: Event) -> None:
        self._state.handle(self, event)

    def transition_to(self, nxt: State) -> None:
        self._state.on_exit(self)
        self._state = nxt
        self._state.on_enter(self)


# ---- Concrete states ----
class Idle(State):
    def handle(self, ctx: Context, event: Event) -> None:
        if event is Event.START:
            ctx.transition_to(RUNNING)


class Running(State):
    def on_enter(self, ctx: Context) -> None:
        ctx.retries = 0                     # start the hardware

    def on_exit(self, ctx: Context) -> None:
        pass                                # stop the hardware

    def handle(self, ctx: Context, event: Event) -> None:
        if event is Event.STOP:
            ctx.transition_to(IDLE)
        elif event is Event.FAULT:
            ctx.transition_to(FAULTED)
        elif event is Event.TIMEOUT:
            ctx.retries += 1
            if ctx.retries > 3:
                ctx.transition_to(FAULTED)


class Faulted(State):
    def handle(self, ctx: Context, event: Event) -> None:
        if event is Event.STOP:
            ctx.transition_to(IDLE)         # acknowledge and reset


# One shared, stateless instance of each state.
IDLE, RUNNING, FAULTED = Idle(), Running(), Faulted()


# ---- Example usage ----
if __name__ == "__main__":
    machine = Context(IDLE)
    machine.dispatch(Event.START)           # Idle -> Running
    assert machine.state.name == "Running"
    machine.dispatch(Event.FAULT)           # Running -> Faulted
    assert machine.state.name == "Faulted"
    machine.dispatch(Event.STOP)            # Faulted -> Idle
    assert machine.state is IDLE
`
  }
});
