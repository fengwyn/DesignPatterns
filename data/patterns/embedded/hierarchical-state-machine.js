DP.registerPattern({
  id: 'hierarchical-state-machine',
  name: 'Hierarchical state machine',
  category: 'embedded',
  group: 'fsm',
  aka: ['HSM', 'Statechart', 'UML state machine'],
  intent: 'Nest states inside superstates so that substates inherit the superstate\'s event handling, and an event a state does not handle bubbles up to its parent.',
  problem: 'In a flat state machine, the same transition is copied into many states: every state must handle "power off" and "fault" the same way, every running substate must handle "stop". The copies drift apart, and the transition count grows with states times shared events.',
  solution: 'Give each state a parent. To dispatch an event, try the current (innermost) state first, then its parent, and so on up the chain until a state handles it. A transition exits states from the current one up to the least common ancestor of source and target, then enters states down to the target and into its initial substates. Entry and exit actions on superstates run once for the whole group of substates they contain.',
  applicability: [
    'Several states share the same reaction to some events, such as power off, fault or stop.',
    'Modes naturally nest: On contains Idle and Active, Active contains Heating and Holding.',
    'Setup and teardown should run once around a group of states, not in each of them.',
    'The design is drawn as a UML statechart and the code should mirror it.'
  ],
  participants: [
    ['State', 'A const descriptor: name, parent, initial substate, and the handler, entry and exit functions.'],
    ['Superstate', 'A state with children; handles the events its children share.'],
    ['Engine', 'Bubbles events up the parent chain and runs exit and entry actions along the transition path.'],
    ['Context', 'The machine object with the current state and the data the actions use.']
  ],
  pros: [
    'Shared transitions are written once, in the superstate.',
    'Entry and exit actions on superstates bracket whole groups of states.',
    'Matches UML statecharts, so diagrams and code line up.',
    'Adding a substate does not touch the transitions its parent already handles.'
  ],
  cons: [
    'The engine is more complex than a flat machine; get it from a tested library or test it well.',
    'Understanding where an event is handled means walking up the hierarchy.',
    'Deep nesting makes transitions costly and hard to follow; two or three levels is typical.'
  ],
  related: ['table-fsm', 'switch-fsm', 'state', 'active-object', 'chain-of-responsibility'],
  keywords: ['hsm', 'hierarchical', 'statechart', 'uml', 'nested states', 'superstate', 'substate', 'state machine', 'qp', 'entry', 'exit', 'lca'],
  embedded: {
    useCases: [
      {
        title: 'Appliance and heater controllers',
        text: 'An On superstate handles power-off and faults for Idle, Heating and Holding, and its entry and exit switch the power stage once.'
      },
      {
        title: 'Communication stacks',
        text: 'A Connected superstate handles link loss for every substate of a session (authenticating, idle, transferring), instead of each one repeating it.'
      },
      {
        title: 'Device operating modes',
        text: 'Operational and Maintenance superstates, each with their own substates, where a service command or a fault always lands in the right place.'
      }
    ],
    notes: [
      'State descriptors are `const` and live in flash; the only RAM is the pointer to the current state.',
      'Bound the hierarchy depth (here `kMaxDepth`) so the entry path fits a fixed array on the stack.',
      'Do not start a transition from an entry or exit action; run-to-completion keeps the engine simple and predictable.',
      'For production work, the QP/C and QP/C++ frameworks implement full UML semantics and pair this with Active Objects.'
    ]
  },
  cStyle: 'In C each state is a `static const` struct with a parent pointer and function pointers for handle, entry and exit, and the machine is a struct holding a pointer to the current state. The states refer to each other, so declare them first and define them after the handlers.',
  templates: {
    cpp: String.raw`
// Hierarchical state machine - generic template (C++17, const state tree in flash, no heap)
#include <cstdint>

enum class Event : std::uint8_t { PowerOn, PowerOff, Start, Stop, TempReached, TempLow, Fault, Reset };
enum class Result : std::uint8_t { Handled, Unhandled };

class Hsm;

// A state is const data: its place in the tree and its three functions.
struct StateDef {
    const char* name;
    const StateDef* parent;            // nullptr: top-level state
    const StateDef* initial;           // substate entered automatically, or nullptr
    Result (*handle)(Hsm&, Event);     // Unhandled passes the event to the parent
    void (*entry)(Hsm&);
    void (*exit)(Hsm&);
};

// ---- Engine ----
class Hsm {
public:
    static constexpr int kMaxDepth = 8;

    void start(const StateDef& initial) { enterFrom(nullptr, initial); }

    // Try the innermost state first, then each parent in turn.
    void dispatch(Event e) {
        for (const StateDef* s = current_; s != nullptr; s = s->parent) {
            if (s->handle != nullptr && s->handle(*this, e) == Result::Handled) return;
        }
    }

    // Call from a handler, then return Result::Handled.
    void transitionTo(const StateDef& target) {
        const StateDef* lca = commonAncestor(current_, &target);
        if (lca == &target) lca = target.parent;     // target encloses us: exit and re-enter it
        for (const StateDef* s = current_; s != lca; s = s->parent) {
            if (s->exit != nullptr) s->exit(*this);
        }
        enterFrom(lca, target);
    }

    bool isIn(const StateDef& state) const {
        for (const StateDef* s = current_; s != nullptr; s = s->parent) {
            if (s == &state) return true;
        }
        return false;
    }

    const StateDef& current() const { return *current_; }

    std::int16_t setpoint = 60;      // data the actions share

private:
    static int depth(const StateDef* s) {
        int d = 0;
        for (; s != nullptr; s = s->parent) ++d;
        return d;
    }

    static const StateDef* commonAncestor(const StateDef* a, const StateDef* b) {
        int da = depth(a);
        int db = depth(b);
        for (; da > db; --da) a = a->parent;
        for (; db > da; --db) b = b->parent;
        while (a != b) { a = a->parent; b = b->parent; }
        return a;                                    // nullptr if they share no ancestor
    }

    // Enter every state below 'from' down to 'target', outermost first, then its initial substates.
    void enterFrom(const StateDef* from, const StateDef& target) {
        const StateDef* path[kMaxDepth];
        int n = 0;
        for (const StateDef* s = &target; s != from && n < kMaxDepth; s = s->parent) path[n++] = s;
        while (n > 0) {
            const StateDef* s = path[--n];
            if (s->entry != nullptr) s->entry(*this);
        }
        current_ = &target;
        while (current_->initial != nullptr) {
            current_ = current_->initial;
            if (current_->entry != nullptr) current_->entry(*this);
        }
    }

    const StateDef* current_ = nullptr;
};

// ---- The state tree ----
//   Off
//   On                  handles PowerOff and Fault for everything inside it
//   +-- Idle            (initial)
//   +-- Active          handles Stop; entry starts the heater, exit stops it
//   |   +-- Heating     (initial)
//   |   +-- Holding
//   +-- Faulted
extern const StateDef kOff, kOn, kIdle, kActive, kHeating, kHolding, kFaulted;

static Result offHandle(Hsm& m, Event e) {
    if (e != Event::PowerOn) return Result::Unhandled;
    m.transitionTo(kOn);
    return Result::Handled;
}

static Result onHandle(Hsm& m, Event e) {
    switch (e) {
    case Event::PowerOff: m.transitionTo(kOff); return Result::Handled;
    case Event::Fault:    m.transitionTo(kFaulted); return Result::Handled;
    default:              return Result::Unhandled;
    }
}
static void onEntry(Hsm&) { /* enable the power stage */ }
static void onExit(Hsm&)  { /* disable the power stage */ }

static Result idleHandle(Hsm& m, Event e) {
    if (e != Event::Start) return Result::Unhandled;
    m.transitionTo(kActive);
    return Result::Handled;
}

static Result activeHandle(Hsm& m, Event e) {
    if (e != Event::Stop) return Result::Unhandled;
    m.transitionTo(kIdle);
    return Result::Handled;
}
static void activeEntry(Hsm&) { /* start the heater PWM */ }
static void activeExit(Hsm&)  { /* heater output off */ }

static Result heatingHandle(Hsm& m, Event e) {
    if (e != Event::TempReached) return Result::Unhandled;
    m.transitionTo(kHolding);
    return Result::Handled;
}

static Result holdingHandle(Hsm& m, Event e) {
    if (e != Event::TempLow) return Result::Unhandled;
    m.transitionTo(kHeating);
    return Result::Handled;
}

static Result faultedHandle(Hsm& m, Event e) {
    if (e == Event::Fault) return Result::Handled;          // already faulted: swallow repeats
    if (e != Event::Reset) return Result::Unhandled;
    m.transitionTo(kIdle);
    return Result::Handled;
}

//                          name       parent    initial    handle         entry        exit
const StateDef kOff     = { "Off",     nullptr,  nullptr,   offHandle,     nullptr,     nullptr };
const StateDef kOn      = { "On",      nullptr,  &kIdle,    onHandle,      onEntry,     onExit };
const StateDef kIdle    = { "Idle",    &kOn,     nullptr,   idleHandle,    nullptr,     nullptr };
const StateDef kActive  = { "Active",  &kOn,     &kHeating, activeHandle,  activeEntry, activeExit };
const StateDef kHeating = { "Heating", &kActive, nullptr,   heatingHandle, nullptr,     nullptr };
const StateDef kHolding = { "Holding", &kActive, nullptr,   holdingHandle, nullptr,     nullptr };
const StateDef kFaulted = { "Faulted", &kOn,     nullptr,   faultedHandle, nullptr,     nullptr };

// ---- Example usage ----
void exampleUsage() {
    Hsm heater;
    heater.start(kOff);
    heater.dispatch(Event::PowerOn);       // Off -> On -> Idle (initial substate)
    heater.dispatch(Event::Start);         // Idle -> Active -> Heating
    heater.dispatch(Event::TempReached);   // Heating -> Holding
    heater.dispatch(Event::Fault);         // handled by On: exit Holding, Active; enter Faulted
    heater.dispatch(Event::PowerOff);      // handled by On: exit Faulted, On; enter Off
}
`,
    c: String.raw`
/* Hierarchical state machine in C: const state descriptors with parent pointers, events bubble up */
#include <stddef.h>
#include <stdint.h>

typedef enum {
    EV_POWER_ON, EV_POWER_OFF, EV_START, EV_STOP, EV_TEMP_REACHED, EV_TEMP_LOW, EV_FAULT, EV_RESET
} event_t;
typedef enum { HANDLED, UNHANDLED } result_t;

typedef struct hsm hsm_t;
typedef struct state state_t;

/* A state is const data: its place in the tree and its three functions. */
struct state {
    const char *name;
    const state_t *parent;                      /* NULL: top-level state */
    const state_t *initial;                     /* substate entered automatically, or NULL */
    result_t (*handle)(hsm_t *m, event_t ev);   /* UNHANDLED passes the event to the parent */
    void (*entry)(hsm_t *m);
    void (*exit)(hsm_t *m);
};

struct hsm {
    const state_t *current;
    int16_t setpoint;                           /* data the actions share */
};

#define HSM_MAX_DEPTH 8

/* ---- Engine ---- */
static int depth(const state_t *s)
{
    int d = 0;
    for (; s != NULL; s = s->parent) {
        d++;
    }
    return d;
}

static const state_t *common_ancestor(const state_t *a, const state_t *b)
{
    int da = depth(a);
    int db = depth(b);
    for (; da > db; da--) { a = a->parent; }
    for (; db > da; db--) { b = b->parent; }
    while (a != b) {
        a = a->parent;
        b = b->parent;
    }
    return a;                                   /* NULL if they share no ancestor */
}

/* Enter every state below 'from' down to 'target', outermost first, then its initial substates. */
static void enter_from(hsm_t *m, const state_t *from, const state_t *target)
{
    const state_t *path[HSM_MAX_DEPTH];
    const state_t *s;
    int n = 0;
    for (s = target; s != from && n < HSM_MAX_DEPTH; s = s->parent) {
        path[n++] = s;
    }
    while (n > 0) {
        s = path[--n];
        if (s->entry != NULL) { s->entry(m); }
    }
    m->current = target;
    while (m->current->initial != NULL) {
        m->current = m->current->initial;
        if (m->current->entry != NULL) { m->current->entry(m); }
    }
}

void hsm_start(hsm_t *m, const state_t *initial)
{
    m->current = NULL;
    enter_from(m, NULL, initial);
}

/* Call from a handler, then return HANDLED. */
void hsm_transition(hsm_t *m, const state_t *target)
{
    const state_t *lca = common_ancestor(m->current, target);
    const state_t *s;
    if (lca == target) {
        lca = target->parent;                   /* target encloses us: exit and re-enter it */
    }
    for (s = m->current; s != lca; s = s->parent) {
        if (s->exit != NULL) { s->exit(m); }
    }
    enter_from(m, lca, target);
}

/* Try the innermost state first, then each parent in turn. */
void hsm_dispatch(hsm_t *m, event_t ev)
{
    const state_t *s;
    for (s = m->current; s != NULL; s = s->parent) {
        if (s->handle != NULL && s->handle(m, ev) == HANDLED) {
            return;
        }
    }
}

/* ---- The state tree ----
 *   OFF
 *   ON                 handles POWER_OFF and FAULT for everything inside it
 *   +-- IDLE           (initial)
 *   +-- ACTIVE         handles STOP; entry starts the heater, exit stops it
 *   |   +-- HEATING    (initial)
 *   |   +-- HOLDING
 *   +-- FAULTED
 */
static const state_t st_off, st_on, st_idle, st_active, st_heating, st_holding, st_faulted;

static result_t off_handle(hsm_t *m, event_t ev)
{
    if (ev != EV_POWER_ON) { return UNHANDLED; }
    hsm_transition(m, &st_on);
    return HANDLED;
}

static result_t on_handle(hsm_t *m, event_t ev)
{
    switch (ev) {
    case EV_POWER_OFF: hsm_transition(m, &st_off); return HANDLED;
    case EV_FAULT:     hsm_transition(m, &st_faulted); return HANDLED;
    default:           return UNHANDLED;
    }
}
static void on_entry(hsm_t *m) { (void)m; /* enable the power stage */ }
static void on_exit(hsm_t *m)  { (void)m; /* disable the power stage */ }

static result_t idle_handle(hsm_t *m, event_t ev)
{
    if (ev != EV_START) { return UNHANDLED; }
    hsm_transition(m, &st_active);
    return HANDLED;
}

static result_t active_handle(hsm_t *m, event_t ev)
{
    if (ev != EV_STOP) { return UNHANDLED; }
    hsm_transition(m, &st_idle);
    return HANDLED;
}
static void active_entry(hsm_t *m) { (void)m; /* start the heater PWM */ }
static void active_exit(hsm_t *m)  { (void)m; /* heater output off */ }

static result_t heating_handle(hsm_t *m, event_t ev)
{
    if (ev != EV_TEMP_REACHED) { return UNHANDLED; }
    hsm_transition(m, &st_holding);
    return HANDLED;
}

static result_t holding_handle(hsm_t *m, event_t ev)
{
    if (ev != EV_TEMP_LOW) { return UNHANDLED; }
    hsm_transition(m, &st_heating);
    return HANDLED;
}

static result_t faulted_handle(hsm_t *m, event_t ev)
{
    if (ev == EV_FAULT) { return HANDLED; }    /* already faulted: swallow repeats */
    if (ev != EV_RESET) { return UNHANDLED; }
    hsm_transition(m, &st_idle);
    return HANDLED;
}

/*                                 name       parent       initial      handle          entry         exit */
static const state_t st_off     = { "Off",     NULL,        NULL,        off_handle,     NULL,         NULL };
static const state_t st_on      = { "On",      NULL,        &st_idle,    on_handle,      on_entry,     on_exit };
static const state_t st_idle    = { "Idle",    &st_on,      NULL,        idle_handle,    NULL,         NULL };
static const state_t st_active  = { "Active",  &st_on,      &st_heating, active_handle,  active_entry, active_exit };
static const state_t st_heating = { "Heating", &st_active,  NULL,        heating_handle, NULL,         NULL };
static const state_t st_holding = { "Holding", &st_active,  NULL,        holding_handle, NULL,         NULL };
static const state_t st_faulted = { "Faulted", &st_on,      NULL,        faulted_handle, NULL,         NULL };

/* ---- Example usage ---- */
void example_usage(void)
{
    static hsm_t heater = { NULL, 60 };
    hsm_start(&heater, &st_off);
    hsm_dispatch(&heater, EV_POWER_ON);       /* OFF -> ON -> IDLE (initial substate) */
    hsm_dispatch(&heater, EV_START);          /* IDLE -> ACTIVE -> HEATING */
    hsm_dispatch(&heater, EV_TEMP_REACHED);   /* HEATING -> HOLDING */
    hsm_dispatch(&heater, EV_FAULT);          /* handled by ON: exit HOLDING, ACTIVE; enter FAULTED */
    hsm_dispatch(&heater, EV_POWER_OFF);      /* handled by ON: exit FAULTED, ON; enter OFF */
}
`
  }
});
