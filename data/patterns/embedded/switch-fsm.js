DP.registerPattern({
  id: 'switch-fsm',
  name: 'Switch-case state machine',
  category: 'embedded',
  group: 'fsm',
  aka: ['Enum-and-switch FSM', 'Nested switch'],
  intent: 'Implement a small finite state machine with a state enum and one `switch` that decides, for each state, what every event does.',
  problem: 'A module has a handful of modes, and its behavior on each input depends on the mode: a button that must be held, a link that connects and retries, a sensor that warms up. Without a deliberate structure the mode ends up spread over several boolean flags, and nobody can say which flag combinations are legal.',
  solution: 'Name every state in one enum and keep the current state in one variable. A single dispatch function switches on the state, and inside each case it switches (or branches) on the event, performs the action and assigns the next state. Entry actions go in one small `enter()` function so they run on every way into a state.',
  applicability: [
    'The machine has few states and events, roughly up to six of each.',
    'You want the simplest code that a reviewer can follow top to bottom.',
    'Several boolean flags currently encode one mode and some of their combinations are impossible.',
    'The machine runs in one context (one task or the main loop), so it needs no locking.'
  ],
  participants: [
    ['State enum', 'Names every state; the current state is one variable of this type.'],
    ['Event enum', 'Names every input the machine reacts to.'],
    ['Dispatch function', 'The outer `switch` on the state, with event handling and transitions in each case.'],
    ['Entry actions', 'One function that runs the side effects of entering a state.']
  ],
  pros: [
    'No framework, no function pointers, nothing to learn.',
    'Fast, and the compiler usually turns it into a jump table.',
    'Easy to step through in a debugger: the state is one readable enum.',
    'Unhandled events are visible as a `default:` that ignores them.'
  ],
  cons: [
    'Grows badly: past a few states the function gets long and the transitions are hard to see at a glance.',
    'Behavior shared between states is duplicated in each case.',
    'Transitions are buried in code, so they cannot be listed or checked automatically.'
  ],
  related: ['table-fsm', 'hierarchical-state-machine', 'state', 'event-loop'],
  keywords: ['state machine', 'fsm', 'switch', 'case', 'enum', 'mode', 'flags', 'transition', 'simple'],
  embedded: {
    useCases: [
      {
        title: 'Connection manager',
        text: 'Idle, connecting, connected and error states for a modem, Wi-Fi or BLE link, with a retry counter and a timeout event from a software timer.'
      },
      {
        title: 'Button gestures',
        text: 'Released, pressed, held and double-click-wait states turn debounced edges and a tick into short-press, long-press and double-click events.'
      },
      {
        title: 'Sensor bring-up',
        text: 'Power-off, warming-up, measuring and fault states for a gas sensor or a GPS module that needs a settle time before its data is valid.'
      }
    ],
    notes: [
      'Feed events from a queue and call the dispatch function from one task, so a transition never runs inside an ISR or re-entrantly.',
      'Keep a `default:` in every inner `switch` and make ignored events explicit; with `-Wswitch-enum` the compiler then reports any state you forgot.',
      'Log `(state, event, next)` on every transition. It is one line of code and makes field logs readable.',
      'When the function no longer fits on a screen, move to a table-driven or hierarchical machine.'
    ]
  },
  cStyle: 'This pattern is native C: an `enum` for states and events, a `static` state variable or a context struct, and a `switch` in a dispatch function. It is the most common state machine in C firmware.',
  templates: {
    cpp: String.raw`
// Switch-case state machine - generic template (C++17, no heap)
#include <cstdint>

enum class State : std::uint8_t { Idle, Connecting, Connected, Error };
enum class Event : std::uint8_t { Connect, LinkUp, LinkDown, Timeout, Reset };

class Connection {
public:
    static constexpr std::uint8_t kMaxRetries = 3;

    State state() const { return state_; }

    // Call from one task or the main loop, never from an ISR.
    void dispatch(Event e) {
        switch (state_) {
        case State::Idle:
            if (e == Event::Connect) enter(State::Connecting);
            break;

        case State::Connecting:
            switch (e) {
            case Event::LinkUp:
                enter(State::Connected);
                break;
            case Event::Timeout:
                if (++retries_ >= kMaxRetries) enter(State::Error);
                else startAttempt();                    // stay in Connecting, try again
                break;
            default:
                break;                                  // other events are ignored here
            }
            break;

        case State::Connected:
            if (e == Event::LinkDown) enter(State::Connecting);
            break;

        case State::Error:
            if (e == Event::Reset) enter(State::Idle);
            break;
        }
    }

private:
    // Entry actions: everything that must happen on any way into a state.
    void enter(State next) {
        state_ = next;
        switch (next) {
        case State::Idle:       retries_ = 0; break;
        case State::Connecting: startAttempt(); break;
        case State::Connected:  retries_ = 0; /* notify the application */ break;
        case State::Error:      /* power the radio down, raise an alarm */ break;
        }
    }

    void startAttempt() { /* send the connect request, start a timeout timer */ }

    State state_ = State::Idle;
    std::uint8_t retries_ = 0;
};

// ---- Example usage ----
void exampleUsage() {
    Connection link;
    link.dispatch(Event::Connect);      // Idle -> Connecting
    link.dispatch(Event::Timeout);      // retry 1, still Connecting
    link.dispatch(Event::LinkUp);       // Connecting -> Connected
    link.dispatch(Event::LinkDown);     // Connected -> Connecting
}
`,
    c: String.raw`
/* Switch-case state machine in C: one enum for states, one switch in the dispatch function */
#include <stdint.h>

typedef enum { ST_IDLE, ST_CONNECTING, ST_CONNECTED, ST_ERROR } conn_state_t;
typedef enum { EV_CONNECT, EV_LINK_UP, EV_LINK_DOWN, EV_TIMEOUT, EV_RESET } conn_event_t;

#define CONN_MAX_RETRIES 3u

typedef struct {
    conn_state_t state;
    uint8_t retries;
} connection_t;

static void start_attempt(connection_t *c)
{
    (void)c;    /* send the connect request, start a timeout timer */
}

/* Entry actions: everything that must happen on any way into a state. */
static void enter(connection_t *c, conn_state_t next)
{
    c->state = next;
    switch (next) {
    case ST_IDLE:       c->retries = 0u; break;
    case ST_CONNECTING: start_attempt(c); break;
    case ST_CONNECTED:  c->retries = 0u; /* notify the application */ break;
    case ST_ERROR:      /* power the radio down, raise an alarm */ break;
    }
}

void conn_init(connection_t *c)
{
    c->state = ST_IDLE;
    c->retries = 0u;
}

/* Call from one task or the main loop, never from an ISR. */
void conn_dispatch(connection_t *c, conn_event_t ev)
{
    switch (c->state) {
    case ST_IDLE:
        if (ev == EV_CONNECT) {
            enter(c, ST_CONNECTING);
        }
        break;

    case ST_CONNECTING:
        switch (ev) {
        case EV_LINK_UP:
            enter(c, ST_CONNECTED);
            break;
        case EV_TIMEOUT:
            if (++c->retries >= CONN_MAX_RETRIES) {
                enter(c, ST_ERROR);
            } else {
                start_attempt(c);                   /* stay in CONNECTING, try again */
            }
            break;
        default:
            break;                                  /* other events are ignored here */
        }
        break;

    case ST_CONNECTED:
        if (ev == EV_LINK_DOWN) {
            enter(c, ST_CONNECTING);
        }
        break;

    case ST_ERROR:
        if (ev == EV_RESET) {
            enter(c, ST_IDLE);
        }
        break;
    }
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static connection_t link;
    conn_init(&link);
    conn_dispatch(&link, EV_CONNECT);       /* IDLE -> CONNECTING */
    conn_dispatch(&link, EV_TIMEOUT);       /* retry 1, still CONNECTING */
    conn_dispatch(&link, EV_LINK_UP);       /* CONNECTING -> CONNECTED */
}
`
  }
});
