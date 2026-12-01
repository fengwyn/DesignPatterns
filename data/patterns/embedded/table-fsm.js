DP.registerPattern({
  id: 'table-fsm',
  name: 'Table-driven state machine',
  category: 'embedded',
  group: 'fsm',
  aka: ['State-transition table', 'Transition matrix'],
  intent: 'Describe a state machine as data: a `[state][event]` table whose cells hold the guard, the action and the next state, interpreted by a small generic engine.',
  problem: 'A machine has grown to many states and events, and the transitions are scattered through nested `switch` statements. Reviewers, testers and safety assessors need to see every state and event combination at once, and to know that none was forgotten.',
  solution: 'Write a two-dimensional table indexed by state and event. Each cell is a transition: an optional guard, an optional action and the next state, or a marker that says the event is ignored in that state. A generic `dispatch()` looks up the cell, checks the guard, runs the action and updates the state. The table is `const`, so it lives in flash.',
  applicability: [
    'There are many states and events, and the full matrix of combinations must be reviewed.',
    'Every combination must be decided explicitly, as in safety-related or certified code.',
    'The transition structure is generated from a model or a spreadsheet, or should be printable as documentation.',
    'You want the engine tested once and each machine expressed as data.'
  ],
  participants: [
    ['Transition', 'One table cell: guard, action and next state.'],
    ['Transition table', 'The `const` `[state][event]` matrix, stored in ROM.'],
    ['Engine', 'Looks up the cell for the current state and event and applies it.'],
    ['Context', 'The data the guards and actions read and change, passed to every action.']
  ],
  pros: [
    'All transitions are visible in one place, in a grid that reviewers can check cell by cell.',
    'Every state and event combination has an explicit answer, including "ignored".',
    'The table is `const` data in flash and costs no RAM.',
    'The engine is small and tested once; machines can be generated from a model.'
  ],
  cons: [
    'A dense table is mostly empty when few events matter per state; a sparse list of rows is smaller.',
    'Actions are separate functions, so following one scenario means jumping between table and code.',
    'Hierarchy is not expressed; shared transitions are repeated in every row.'
  ],
  related: ['switch-fsm', 'hierarchical-state-machine', 'state', 'command'],
  keywords: ['state machine', 'fsm', 'table', 'transition table', 'matrix', 'rom', 'flash', 'guard', 'action', 'data driven', 'safety'],
  embedded: {
    useCases: [
      {
        title: 'Protocol engines',
        text: 'A Modbus, J1939 or bootloader session with many states and message types, where the table doubles as the protocol specification.'
      },
      {
        title: 'Safety-related controllers',
        text: 'Door, burner or charging controllers where an assessor must verify that every event in every state has a defined, reviewed response.'
      },
      {
        title: 'Generated machines',
        text: 'Tables produced from a spreadsheet or a modeling tool by a script, so the model and the firmware never drift apart.'
      }
    ],
    notes: [
      'Make the table `static const` (C) or `static constexpr` (C++) so the linker places it in flash.',
      'Bounds-check the state and event before indexing; a corrupted state variable must not read outside the table.',
      'When most cells are empty, use a sparse list of `{state, event, guard, action, next}` rows and scan it; it is smaller and still reviewable.',
      'Generate a transition diagram from the table (a short script that prints Graphviz) and keep it in the docs.'
    ]
  },
  cStyle: 'This is the classic C form: `enum` states and events, a `static const` array of structs with function pointers for guards and actions, and a dispatch function that indexes it. Designated initializers (C99) keep the table readable.',
  templates: {
    cpp: String.raw`
// Table-driven state machine - generic template (C++17, table in flash, no heap)
#include <cstddef>
#include <cstdint>

enum State : std::uint8_t { Idle, Running, Fault, kStateCount, kIgnore = 0xFF };
enum Event : std::uint8_t { Start, Stop, Overheat, Ack, kEventCount };

struct Machine;
using Guard  = bool (*)(const Machine&);
using Action = void (*)(Machine&);

// One cell of the table: optional guard, optional action, next state (kIgnore: event not handled).
struct Transition {
    Guard guard;
    Action action;
    std::uint8_t next;
};

// ---- Context: the data guards and actions work on ----
struct Machine {
    std::uint8_t state = Idle;
    std::uint16_t faults = 0;
    bool sensorOk = true;
};

// ---- Guards and actions ----
static bool sensorOk(const Machine& m) { return m.sensorOk; }
static void startMotor(Machine&) { /* enable the driver */ }
static void stopMotor(Machine&) { /* disable the driver */ }
static void tripFault(Machine& m) { stopMotor(m); ++m.faults; }

// ---- The table: one row per state, one column per event ----
constexpr Transition kIgnored{nullptr, nullptr, kIgnore};

static constexpr Transition kTable[kStateCount][kEventCount] = {
    //            Start                                Stop                           Overheat                       Ack
    /* Idle    */ { {sensorOk, startMotor, Running},   kIgnored,                      kIgnored,                      kIgnored },
    /* Running */ { kIgnored,                          {nullptr, stopMotor, Idle},    {nullptr, tripFault, Fault},   kIgnored },
    /* Fault   */ { kIgnored,                          kIgnored,                      kIgnored,                      {nullptr, nullptr, Idle} },
};

// ---- Engine: generic, tested once ----
// Returns true if the event caused a transition.
bool dispatch(Machine& m, Event e) {
    if (m.state >= kStateCount || e >= kEventCount) return false;   // never index outside the table
    const Transition& t = kTable[m.state][e];
    if (t.next == kIgnore) return false;
    if (t.guard && !t.guard(m)) return false;
    if (t.action) t.action(m);
    m.state = t.next;
    return true;
}

// ---- Example usage ----
void exampleUsage() {
    Machine m;
    dispatch(m, Start);       // Idle -> Running (guard: sensor ok)
    dispatch(m, Overheat);    // Running -> Fault, motor stopped
    dispatch(m, Start);       // ignored in Fault
    dispatch(m, Ack);         // Fault -> Idle
}
`,
    c: String.raw`
/* Table-driven state machine in C: a const [state][event] table in flash and a tiny engine */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum { ST_IDLE, ST_RUNNING, ST_FAULT, ST_COUNT, ST_IGNORE = 0xFF } state_t;
typedef enum { EV_START, EV_STOP, EV_OVERHEAT, EV_ACK, EV_COUNT } event_t;

typedef struct machine machine_t;
typedef bool (*guard_fn)(const machine_t *m);
typedef void (*action_fn)(machine_t *m);

/* One cell of the table: optional guard, optional action, next state (ST_IGNORE: not handled). */
typedef struct {
    guard_fn guard;
    action_fn action;
    uint8_t next;
} transition_t;

/* ---- Context: the data guards and actions work on ---- */
struct machine {
    uint8_t state;
    uint16_t faults;
    bool sensor_ok;
};

/* ---- Guards and actions ---- */
static bool sensor_ok(const machine_t *m) { return m->sensor_ok; }
static void start_motor(machine_t *m) { (void)m; /* enable the driver */ }
static void stop_motor(machine_t *m) { (void)m; /* disable the driver */ }
static void trip_fault(machine_t *m) { stop_motor(m); m->faults++; }

/* ---- The table: one row per state, one column per event ---- */
#define IGNORED          { NULL, NULL, ST_IGNORE }
#define GO(next, action) { NULL, (action), (next) }

static const transition_t table[ST_COUNT][EV_COUNT] = {
    /*                EV_START                              EV_STOP                     EV_OVERHEAT                  EV_ACK */
    [ST_IDLE]    = { { sensor_ok, start_motor, ST_RUNNING }, IGNORED,                    IGNORED,                     IGNORED },
    [ST_RUNNING] = { IGNORED,                               GO(ST_IDLE, stop_motor),    GO(ST_FAULT, trip_fault),    IGNORED },
    [ST_FAULT]   = { IGNORED,                               IGNORED,                    IGNORED,                     GO(ST_IDLE, NULL) },
};

/* ---- Engine: generic, tested once ---- */
void machine_init(machine_t *m)
{
    m->state = ST_IDLE;
    m->faults = 0u;
    m->sensor_ok = true;
}

/* Returns true if the event caused a transition. */
bool machine_dispatch(machine_t *m, event_t ev)
{
    const transition_t *t;
    if (m->state >= ST_COUNT || (unsigned)ev >= EV_COUNT) {
        return false;                       /* never index outside the table */
    }
    t = &table[m->state][ev];
    if (t->next == ST_IGNORE) {
        return false;
    }
    if (t->guard != NULL && !t->guard(m)) {
        return false;
    }
    if (t->action != NULL) {
        t->action(m);
    }
    m->state = t->next;
    return true;
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static machine_t m;
    machine_init(&m);
    (void)machine_dispatch(&m, EV_START);      /* IDLE -> RUNNING (guard: sensor ok) */
    (void)machine_dispatch(&m, EV_OVERHEAT);   /* RUNNING -> FAULT, motor stopped */
    (void)machine_dispatch(&m, EV_ACK);        /* FAULT -> IDLE */
}
`
  }
});
