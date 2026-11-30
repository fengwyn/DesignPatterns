DP.registerPattern({
  id: 'facade',
  name: 'Facade',
  category: 'structural',
  aka: [],
  intent: 'Provide a unified interface to a set of interfaces in a subsystem. A facade defines a higher-level interface that makes the subsystem easier to use.',
  problem: 'One high-level action ("take a measurement", "connect to Wi-Fi", "enter low-power mode") takes a precise sequence of calls across several modules. Every caller repeats the sequence, gets the order wrong sometimes, and depends on all of those modules.',
  solution: 'Create a facade that offers a few high-level operations and orchestrates the subsystem internally. Clients use the facade; code that needs fine control can still reach the subsystem directly.',
  applicability: [
    'You want a simple interface to a complex subsystem.',
    'You want to reduce how many modules a client depends on.',
    'You want to layer a system, with one entry point per layer.'
  ],
  participants: [
    ['Facade', 'Knows which subsystem classes handle a request and in what order.'],
    ['Subsystem classes', 'Do the actual work and know nothing about the facade.'],
    ['Client', 'Talks to the facade.']
  ],
  pros: [
    'A simpler API for the common cases.',
    'Less coupling between clients and the subsystem.',
    'The correct sequence lives in one place.'
  ],
  cons: [
    'Can grow into a "god object" if it absorbs too much.',
    'May hide flexibility that some clients need.'
  ],
  related: ['abstract-factory', 'mediator', 'singleton', 'adapter'],
  keywords: ['simple api', 'entry point', 'subsystem', 'sequence', 'module header', 'service', 'layer'],
  embedded: {
    useCases: [
      {
        title: 'Low-power entry',
        text: '`Power::enterStop()` disables peripherals, configures wake-up pins, switches clocks and finally executes WFI, in the one correct order.'
      },
      {
        title: 'Connectivity',
        text: '`Network::connect(ssid, pass)` hides radio initialization, the driver, DHCP and DNS setup for a Wi-Fi or LTE module.'
      },
      {
        title: 'Measurement pipeline',
        text: '`Measurement::takeSample()` powers the analog front end, waits for settling, triggers the ADC and DMA, and applies calibration.'
      }
    ],
    notes: [
      'A facade is a natural boundary for an RTOS task or for a module\'s public header.',
      'Keep hardware details out of the facade\'s interface so tests can drive it with mocked subsystems.'
    ]
  },
  cStyle: 'In C, a facade is a module header (`power.h`) whose few functions call into several lower-level modules. Keep the lower-level headers out of the facade\'s header.',
  templates: {
    cpp: String.raw`
// Facade - generic template (C++17)
#include <cstdint>

// ---- Subsystem classes, each with its own detailed API ----
class SubsystemA {
public:
    void powerOn() { /* ... */ }
    void powerOff() { /* ... */ }
};

class SubsystemB {
public:
    bool configure(std::uint32_t rate) { return rate != 0; }
    void start() { /* ... */ }
    void stop() { /* ... */ }
};

class SubsystemC {
public:
    std::int32_t read() { return 42; }
    std::int32_t calibrate(std::int32_t raw) const { return raw - 2; }
};

// ---- Facade: a few high-level operations; the sequencing lives here ----
class Facade {
public:
    Facade(SubsystemA& a, SubsystemB& b, SubsystemC& c) : a_(a), b_(b), c_(c) {}

    bool start(std::uint32_t rate) {
        a_.powerOn();
        if (!b_.configure(rate)) {
            a_.powerOff();               // undo on failure
            return false;
        }
        b_.start();
        return true;
    }

    std::int32_t sample() { return c_.calibrate(c_.read()); }

    void stop() {
        b_.stop();
        a_.powerOff();
    }

private:
    SubsystemA& a_;
    SubsystemB& b_;
    SubsystemC& c_;
};

// ---- Example usage ----
void exampleUsage() {
    SubsystemA a;
    SubsystemB b;
    SubsystemC c;
    Facade measurement(a, b, c);

    if (measurement.start(1000)) {
        std::int32_t value = measurement.sample();
        (void)value;
        measurement.stop();
    }
}
`,
    c: String.raw`
/* Facade in C: one small header hides a multi-module sequence */
#include <stdbool.h>
#include <stdint.h>

/* ---- Subsystem modules (normally in their own .h/.c files) ---- */
static void    afe_power(bool on)              { (void)on; /* analog front end */ }
static bool    adc_configure(uint32_t rate_hz) { return rate_hz != 0u; }
static void    adc_start(void)                 { }
static void    adc_stop(void)                  { }
static int32_t adc_read_raw(void)              { return 1234; }
static int32_t cal_apply(int32_t raw)          { return raw - 2; }

/* ---- measurement.h: the facade, the only public API ---- */
bool    measurement_start(uint32_t rate_hz);
int32_t measurement_sample(void);
void    measurement_stop(void);

/* ---- measurement.c ---- */
bool measurement_start(uint32_t rate_hz)
{
    afe_power(true);
    if (!adc_configure(rate_hz)) {
        afe_power(false);           /* undo on failure, in the right order */
        return false;
    }
    adc_start();
    return true;
}

int32_t measurement_sample(void)
{
    return cal_apply(adc_read_raw());
}

void measurement_stop(void)
{
    adc_stop();
    afe_power(false);
}
`,
    python: String.raw`
# Facade in Python: one class runs the multi-step sequence across several subsystems
from __future__ import annotations


# ---- Subsystem classes, each with its own detailed API ----
class SubsystemA:
    def __init__(self) -> None:
        self.powered = False

    def power_on(self) -> None:
        self.powered = True

    def power_off(self) -> None:
        self.powered = False


class SubsystemB:
    def __init__(self) -> None:
        self.running = False

    def configure(self, rate: int) -> bool:
        return rate > 0

    def start(self) -> None:
        self.running = True

    def stop(self) -> None:
        self.running = False


class SubsystemC:
    def read(self) -> int:
        return 42

    def calibrate(self, raw: int) -> int:
        return raw - 2


# ---- Facade: a few high-level operations; the sequencing lives here ----
class Facade:
    def __init__(self, a: SubsystemA, b: SubsystemB, c: SubsystemC) -> None:
        self._a = a
        self._b = b
        self._c = c

    def start(self, rate: int) -> bool:
        self._a.power_on()
        if not self._b.configure(rate):
            self._a.power_off()             # undo on failure
            return False
        self._b.start()
        return True

    def sample(self) -> int:
        return self._c.calibrate(self._c.read())

    def stop(self) -> None:
        self._b.stop()
        self._a.power_off()


# ---- Example usage ----
if __name__ == "__main__":
    a, b, c = SubsystemA(), SubsystemB(), SubsystemC()
    measurement = Facade(a, b, c)

    if measurement.start(1000):
        try:
            assert measurement.sample() == 40
        finally:
            measurement.stop()              # always power down, even on an error
    assert not a.powered and not b.running
    assert not measurement.start(0) and not a.powered
`
  }
});
