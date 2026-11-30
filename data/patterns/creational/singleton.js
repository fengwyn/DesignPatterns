DP.registerPattern({
  id: 'singleton',
  name: 'Singleton',
  category: 'creational',
  aka: [],
  intent: 'Ensure a class has only one instance, and provide a global point of access to it.',
  problem: 'Some things exist exactly once: the clock tree, the watchdog, the log sink, the flash controller. Two instances would configure the same registers in conflicting ways, but threading a reference through every module feels heavy.',
  solution: 'Make the constructor private and expose a static accessor that returns the one instance, created on first use or statically at startup. Copying and moving are disabled.',
  applicability: [
    'There must be exactly one instance of a class, reachable from a well-known access point.',
    'The single instance maps to a unique hardware resource.',
    'The sole instance should be extensible by subclassing without changing clients.'
  ],
  participants: [
    ['Singleton', 'Defines the static accessor and owns its unique instance.']
  ],
  pros: [
    'Controlled access to the single instance.',
    'Lazy or ordered initialization.',
    'Cleaner than a bare global variable.'
  ],
  cons: [
    'It is still hidden global state, which couples modules together.',
    'Hard to replace with a fake in unit tests.',
    'Initialization order and thread or ISR safety need care.',
    'Often overused. Prefer creating the one instance in main() and passing references.'
  ],
  related: ['facade', 'abstract-factory', 'flyweight', 'state'],
  keywords: ['single instance', 'global', 'meyers', 'module', 'static', 'unique hardware', 'logger', 'watchdog'],
  embedded: {
    useCases: [
      {
        title: 'Unique peripherals',
        text: 'One `ClockController`, one `Watchdog`, one `FlashController`. The singleton stops two modules from configuring the same hardware block differently.'
      },
      {
        title: 'System-wide services',
        text: 'An event logger, a fault manager or a time base that every module calls into.'
      },
      {
        title: 'Memory-mapped register blocks',
        text: 'A class that wraps the registers at a fixed address can only sensibly exist once per peripheral instance.'
      }
    ],
    notes: [
      'A function-local static emits an initialization guard and may pull in locking code (`__cxa_guard_acquire`). Use `-fno-threadsafe-statics` if the first call happens before the scheduler starts, or use a namespace-scope instance.',
      'Never make the first call to `instance()` from an ISR.',
      'For testability, have modules take a reference to an interface, and let only `main()` touch the concrete singleton.'
    ]
  },
  cStyle: 'In C, a singleton is a `static` struct inside one .c file plus accessor functions: a module with file-scope state. Expose an opaque handle, or no handle at all.',
  templates: {
    cpp: String.raw`
// Singleton - generic template (C++17)
#include <cstdint>

class Singleton {
public:
    // Global access point. The instance is created on the first call (Meyers singleton).
    // Function-local statics emit an init guard. With -fno-threadsafe-statics, make sure
    // the first call happens before the RTOS scheduler and interrupts start.
    static Singleton& instance() {
        static Singleton theInstance;
        return theInstance;
    }

    // Non-copyable and non-movable: there can be only one.
    Singleton(const Singleton&) = delete;
    Singleton& operator=(const Singleton&) = delete;
    Singleton(Singleton&&) = delete;
    Singleton& operator=(Singleton&&) = delete;

    void doSomething(std::uint32_t value) { state_ += value; }
    std::uint32_t state() const { return state_; }

private:
    Singleton() = default;          // only instance() can construct
    ~Singleton() = default;
    std::uint32_t state_ = 0;
};

// ---- Variant: "one instance by convention" (testable) ----
// Modules depend on an interface; only main() knows about the single instance.
class ILogger {
public:
    virtual void log(const char* msg) = 0;
protected:
    ~ILogger() = default;
};

class UartLogger final : public ILogger {
public:
    void log(const char* msg) override { (void)msg; /* write to the UART */ }
};

class Module {
public:
    explicit Module(ILogger& logger) : logger_(logger) {}
    void run() { logger_.log("running"); }
private:
    ILogger& logger_;
};

// ---- Example usage ----
void exampleUsage() {
    Singleton::instance().doSomething(5);

    static UartLogger logger;       // the one instance, owned by the application
    Module module(logger);          // injected, so a test can pass a fake logger
    module.run();
}
`,
    c: String.raw`
/* Singleton in C: a module whose one instance lives in a single .c file */
#include <stdbool.h>
#include <stdint.h>

/* ---- singleton.h: public interface, no struct exposed ---- */
void     singleton_init(uint32_t config);
void     singleton_do_something(uint32_t value);
uint32_t singleton_state(void);

/* ---- singleton.c: the one instance ---- */
static struct {
    bool     initialized;
    uint32_t config;
    uint32_t state;
} s_instance;                       /* zero-initialized at startup (.bss) */

void singleton_init(uint32_t config)
{
    if (s_instance.initialized) {
        return;                     /* idempotent: a second init is ignored */
    }
    s_instance.config = config;
    s_instance.state = 0u;
    s_instance.initialized = true;
}

void singleton_do_something(uint32_t value)
{
    /* If this is called from both ISR and task context, wrap it in a critical section. */
    s_instance.state += value;
}

uint32_t singleton_state(void)
{
    return s_instance.state;
}
`
  }
});
