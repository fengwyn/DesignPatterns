DP.registerPattern({
  id: 'debouncing',
  name: 'Debouncing filter',
  category: 'embedded',
  group: 'hardware',
  aka: ['Debouncer', 'Input filter', 'Contact debounce'],
  intent: 'Turn a noisy digital input, such as a button, switch or relay contact, into a clean signal by sampling it at a fixed rate and changing the output only after the input has held its new level long enough.',
  problem: 'A mechanical contact bounces for several milliseconds when it closes or opens, so one press looks like a burst of edges. An edge interrupt fires many times, a counter counts ten presses, and a menu skips entries. Electrical noise on long cables adds spurious pulses of its own.',
  solution: 'Do not react to edges directly. Sample the raw input from a periodic tick (every 1 to 10 ms) and feed each sample to a filter. An integrator counts up while the input is high and down while it is low, saturating at a threshold, and the output only flips when the counter reaches either end, which also gives hysteresis. For many inputs on one port, a vertical counter debounces eight inputs in parallel with a few bitwise operations. The filter reports pressed and released edges once each.',
  applicability: [
    'Inputs come from buttons, switches, reed contacts, relays or encoders.',
    'Inputs travel over long or noisy wires.',
    'One press must produce exactly one event.',
    'Many inputs need debouncing with little CPU and RAM.'
  ],
  participants: [
    ['Sampler', 'A periodic tick that reads the raw input level.'],
    ['Filter', 'Integrator or vertical counter that decides when the level is stable.'],
    ['Debounced state', 'The clean output level.'],
    ['Edge events', 'Pressed and released, reported once per real change.']
  ],
  pros: [
    'Immune to bounce and to short noise pulses, with hysteresis built in.',
    'Deterministic: the debounce time is threshold times sample period.',
    'Cheap: a byte of state per input, or three bytes for eight inputs.',
    'No edge interrupts, so bouncing contacts cannot flood the CPU.'
  ],
  cons: [
    'Adds latency equal to the debounce time.',
    'Needs a periodic tick, which may keep the CPU from deep sleep.',
    'Pulses shorter than the debounce time are lost by design.'
  ],
  related: ['state', 'observer', 'hardware-proxy', 'cyclic-executive'],
  keywords: ['debounce', 'button', 'switch', 'contact', 'bounce', 'noise', 'filter', 'integrator', 'vertical counter', 'keypad', 'gpio', 'input', 'hysteresis'],
  embedded: {
    useCases: [
      {
        title: 'Buttons and keypads',
        text: 'Front-panel buttons sampled every 2 ms with a 5-sample integrator; a keypad port debounced eight keys at a time with a vertical counter.'
      },
      {
        title: 'Limit switches and door contacts',
        text: 'Industrial inputs on long cables, where noise spikes must not stop a machine but a real contact must be seen within 20 ms.'
      },
      {
        title: 'Wake-up with low power',
        text: 'An edge interrupt wakes the MCU from sleep, then periodic sampling debounces the input before the event is accepted and the tick stops again.'
      }
    ],
    notes: [
      'Typical values: sample every 1 to 5 ms and require 5 to 20 ms of stable input. Measure your contacts with a scope; some bounce much longer.',
      'Sample from a timer tick, not from the input\'s edge interrupt; if you need the edge for wake-up, disable it until the input is stable.',
      'Debounce first, then detect gestures (long press, double click) in a small state machine on the debounced edges.',
      'Add an RC filter and a Schmitt-trigger input in hardware when the signal is very noisy; software then only handles bounce.'
    ]
  },
  cStyle: 'In C each debounced input is a small struct (counter, threshold, state) updated from a timer tick, and the vertical-counter version keeps three `uint8_t` variables for a whole 8-bit port. Both are pure functions of state and sample, so they are easy to test on a PC.',
  templates: {
    cpp: String.raw`
// Debouncing filter - generic template (C++17, integrator per input + 8-input vertical counter)
#include <cstdint>

enum class Edge : std::uint8_t { None, Pressed, Released };

// ---- Integrator for one input ----
// Call update() at a fixed rate with the raw level. The counter saturates at 0 and at
// 'threshold'; the output only flips at either end, which also gives hysteresis.
// Debounce time = threshold x sample period.
class Debouncer {
public:
    explicit Debouncer(std::uint8_t threshold = 5, bool initial = false)
        : threshold_(threshold), count_(initial ? threshold : 0), stable_(initial) {}

    Edge update(bool raw) {
        if (raw) {
            if (count_ < threshold_) ++count_;
        } else {
            if (count_ > 0) --count_;
        }
        if (!stable_ && count_ == threshold_) {
            stable_ = true;
            return Edge::Pressed;
        }
        if (stable_ && count_ == 0) {
            stable_ = false;
            return Edge::Released;
        }
        return Edge::None;
    }

    bool stable() const { return stable_; }

private:
    std::uint8_t threshold_;
    std::uint8_t count_;
    bool stable_;
};

// ---- Vertical counter: debounces 8 inputs of a port at once ----
// Each bit has a 2-bit counter spread over cnt0_ and cnt1_. A bit must differ from the
// debounced state for 4 consecutive samples before it changes.
class PortDebouncer {
public:
    // Returns the bits that changed this sample. state() holds the debounced levels.
    std::uint8_t update(std::uint8_t raw) {
        std::uint8_t changed = static_cast<std::uint8_t>(state_ ^ raw);
        cnt0_ = static_cast<std::uint8_t>(~(cnt0_ & changed));        // reset or count bit 0
        cnt1_ = static_cast<std::uint8_t>(cnt0_ ^ (cnt1_ & changed));  // reset or count bit 1
        changed = static_cast<std::uint8_t>(changed & cnt0_ & cnt1_);  // counted to four: accept
        state_ = static_cast<std::uint8_t>(state_ ^ changed);
        return changed;
    }

    std::uint8_t state() const { return state_; }

private:
    std::uint8_t state_ = 0;
    std::uint8_t cnt0_ = 0xFF;
    std::uint8_t cnt1_ = 0xFF;
};

// ---- Example: sampled from a 2 ms timer tick ----
static Debouncer startButton(5);        // 5 samples x 2 ms = 10 ms
static PortDebouncer keypad;            // 4 samples x 2 ms = 8 ms

static bool readStartPin() { return false; /* (GPIOA->IDR & (1u << 0)) != 0 */ }
static std::uint8_t readKeypadPort() { return 0; /* static_cast<std::uint8_t>(GPIOB->IDR) */ }

// ---- Example usage: call every 2 ms ----
void sampleInputs() {
    if (startButton.update(readStartPin()) == Edge::Pressed) {
        // post a "start pressed" event
    }
    const std::uint8_t changed = keypad.update(readKeypadPort());
    const std::uint8_t pressed = changed & keypad.state();
    const std::uint8_t released = changed & static_cast<std::uint8_t>(~keypad.state());
    (void)pressed;      // one bit per key that went down this sample
    (void)released;
}
`,
    c: String.raw`
/* Debouncing filter in C: an integrator per input, and a vertical counter for 8 inputs at once */
#include <stdbool.h>
#include <stdint.h>

typedef enum { EDGE_NONE, EDGE_PRESSED, EDGE_RELEASED } edge_t;

/* ---- Integrator for one input ----
 * Call debounce_update() at a fixed rate with the raw level. The counter saturates at 0 and at
 * 'threshold'; the output only flips at either end. Debounce time = threshold x sample period. */
typedef struct {
    uint8_t threshold;
    uint8_t count;
    bool stable;
} debounce_t;

void debounce_init(debounce_t *d, uint8_t threshold, bool initial)
{
    d->threshold = threshold;
    d->count = initial ? threshold : 0u;
    d->stable = initial;
}

edge_t debounce_update(debounce_t *d, bool raw)
{
    if (raw) {
        if (d->count < d->threshold) {
            d->count++;
        }
    } else if (d->count > 0u) {
        d->count--;
    }
    if (!d->stable && d->count == d->threshold) {
        d->stable = true;
        return EDGE_PRESSED;
    }
    if (d->stable && d->count == 0u) {
        d->stable = false;
        return EDGE_RELEASED;
    }
    return EDGE_NONE;
}

/* ---- Vertical counter: debounces the 8 inputs of a port at once ----
 * Each bit has a 2-bit counter spread over cnt0 and cnt1. A bit must differ from the
 * debounced state for 4 consecutive samples before it changes. */
typedef struct {
    uint8_t state;
    uint8_t cnt0;
    uint8_t cnt1;
} port_debounce_t;

void port_debounce_init(port_debounce_t *p)
{
    p->state = 0u;
    p->cnt0 = 0xFFu;
    p->cnt1 = 0xFFu;
}

/* Returns the bits that changed this sample; p->state holds the debounced levels. */
uint8_t port_debounce_update(port_debounce_t *p, uint8_t raw)
{
    uint8_t changed = (uint8_t)(p->state ^ raw);
    p->cnt0 = (uint8_t)~(p->cnt0 & changed);            /* reset or count bit 0 */
    p->cnt1 = (uint8_t)(p->cnt0 ^ (p->cnt1 & changed)); /* reset or count bit 1 */
    changed = (uint8_t)(changed & p->cnt0 & p->cnt1);   /* counted to four: accept */
    p->state = (uint8_t)(p->state ^ changed);
    return changed;
}

/* ---- Example: sampled from a 2 ms timer tick ---- */
static debounce_t start_button;         /* 5 samples x 2 ms = 10 ms */
static port_debounce_t keypad;          /* 4 samples x 2 ms = 8 ms */

static bool read_start_pin(void) { return false; /* (GPIOA->IDR & (1u << 0)) != 0 */ }
static uint8_t read_keypad_port(void) { return 0u; /* (uint8_t)GPIOB->IDR */ }

void inputs_init(void)
{
    debounce_init(&start_button, 5u, false);
    port_debounce_init(&keypad);
}

/* ---- Example usage: call every 2 ms ---- */
void sample_inputs(void)
{
    uint8_t changed;
    uint8_t pressed;
    if (debounce_update(&start_button, read_start_pin()) == EDGE_PRESSED) {
        /* post a "start pressed" event */
    }
    changed = port_debounce_update(&keypad, read_keypad_port());
    pressed = (uint8_t)(changed & keypad.state);   /* one bit per key that went down */
    (void)pressed;
}
`
  }
});
