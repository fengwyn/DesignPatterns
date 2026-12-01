DP.registerPattern({
  id: 'proxy',
  name: 'Proxy',
  category: 'structural',
  aka: ['Surrogate'],
  intent: 'Provide a surrogate or placeholder for another object to control access to it.',
  problem: 'Using an object directly is costly, risky or impossible: it lives on another core or processor, it is expensive to initialize, several tasks share it, or every access must be checked or logged.',
  solution: 'Put a proxy with the same interface in front of the real subject. The proxy decides when and how to forward each call: it can create the subject lazily (virtual proxy), send the call over a link (remote proxy), take a lock or check rights (protection proxy), or cache results (caching proxy).',
  applicability: [
    'You need lazy initialization of an expensive object.',
    'The real object lives in another address space, core or device.',
    'Access needs locking, permission checks, logging or caching.'
  ],
  participants: [
    ['Subject', 'The interface shared by the RealSubject and the Proxy.'],
    ['RealSubject', 'The object the proxy stands in for.'],
    ['Proxy', 'Controls access to the RealSubject and forwards to it.']
  ],
  pros: [
    'Adds control without changing clients.',
    'Lazy initialization and transparent remote access.',
    'Locking for a shared resource lives in one place.'
  ],
  cons: [
    'Adds latency.',
    'Hides cost: an innocent-looking call may hit a bus or a mutex.',
    'Proxy and subject must stay in sync.'
  ],
  related: ['adapter', 'decorator', 'facade', 'hardware-proxy', 'handle'],
  keywords: ['surrogate', 'mutex', 'lock', 'shared bus', 'rpc', 'ipc', 'lazy', 'cache', 'remote', 'stub', 'access control'],
  embedded: {
    useCases: [
      {
        title: 'Thread-safe peripheral access',
        text: 'An `I2cBusProxy` takes an RTOS mutex around every transaction, so several tasks can safely share one bus.'
      },
      {
        title: 'Remote objects',
        text: 'On a dual-core MCU, or with a host and a coprocessor, a proxy forwards calls over IPC, a mailbox or UART to the object on the other side, like an RPC stub.'
      },
      {
        title: 'Lazy power-up and caching',
        text: 'A proxy for an external flash or sensor powers the device only on first use, and caches values that rarely change, such as a device ID or calibration data.'
      }
    ],
    notes: [
      'Make the cost visible in naming or documentation, so a proxied bus call does not end up in a tight loop or an ISR.',
      'A locking proxy must never be called from an ISR, because mutexes can block. Provide a separate ISR-safe path if needed.'
    ]
  },
  cStyle: 'In C, a proxy is a module with the same function signatures (or the same ops table) as the real driver that wraps each call with a lock, a check, or a message send.',
  templates: {
    cpp: String.raw`
// Proxy - generic template (C++17)
#include <cstdint>

// ---- Subject: the interface shared by the real object and the proxy ----
class Subject {
public:
    virtual ~Subject() = default;
    virtual std::int32_t request(std::uint8_t arg) = 0;
};

// ---- Real subject: an expensive or shared resource ----
class RealSubject final : public Subject {
public:
    void init() { /* power up, configure... (expensive) */ }
    std::int32_t request(std::uint8_t arg) override { return arg * 2; }
};

// ---- Lock abstraction: map to your RTOS mutex or a critical section ----
class Lock {
public:
    void acquire() { /* e.g. xSemaphoreTake(mutex, portMAX_DELAY) */ }
    void release() { /* e.g. xSemaphoreGive(mutex) */ }
};

class ScopedLock {
public:
    explicit ScopedLock(Lock& lock) : lock_(lock) { lock_.acquire(); }
    ~ScopedLock() { lock_.release(); }
    ScopedLock(const ScopedLock&) = delete;
    ScopedLock& operator=(const ScopedLock&) = delete;
private:
    Lock& lock_;
};

// ---- Proxy: protection (locking) + virtual (lazy init) + caching ----
class Proxy final : public Subject {
public:
    explicit Proxy(RealSubject& real) : real_(real) {}

    std::int32_t request(std::uint8_t arg) override {
        ScopedLock guard(lock_);                      // protection proxy
        if (!initialized_) {                          // virtual proxy
            real_.init();
            initialized_ = true;
        }
        if (cacheValid_ && arg == lastArg_) {         // caching proxy
            return lastResult_;
        }
        lastArg_ = arg;
        lastResult_ = real_.request(arg);
        cacheValid_ = true;
        return lastResult_;
    }

private:
    RealSubject& real_;
    Lock lock_;
    bool initialized_ = false;
    bool cacheValid_ = false;
    std::uint8_t lastArg_ = 0;
    std::int32_t lastResult_ = 0;
};

// ---- Example usage ----
void exampleUsage() {
    static RealSubject device;
    static Proxy proxy(device);
    Subject& subject = proxy;           // clients cannot tell the difference
    (void)subject.request(3);
}
`,
    c: String.raw`
/* Proxy in C: same interface as the real object, adding locking, lazy init and caching */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Subject: the interface shared by the real object and the proxy ---- */
typedef struct {
    int32_t (*request)(void *ctx, uint8_t arg);
    void *ctx;
} subject_t;

/* ---- Real subject: an expensive or shared resource ---- */
static void real_init(void) { /* power up, configure... (expensive) */ }

static int32_t real_request(void *ctx, uint8_t arg)
{
    (void)ctx;
    return (int32_t)arg * 2;
}

/* ---- Lock: map to your RTOS mutex, or a critical section ---- */
static void lock_acquire(void) { /* e.g. xSemaphoreTake(mutex, portMAX_DELAY) */ }
static void lock_release(void) { /* e.g. xSemaphoreGive(mutex) */ }

/* ---- Proxy: protection (locking) + virtual (lazy init) + caching ---- */
typedef struct {
    bool initialized;
    bool cache_valid;
    uint8_t last_arg;
    int32_t last_result;
} proxy_t;

static int32_t proxy_request(void *ctx, uint8_t arg)
{
    proxy_t *p = (proxy_t *)ctx;
    int32_t result;

    lock_acquire();                                   /* protection proxy */
    if (!p->initialized) {                            /* virtual (lazy) proxy */
        real_init();
        p->initialized = true;
    }
    if (p->cache_valid && p->last_arg == arg) {       /* caching proxy */
        result = p->last_result;
    } else {
        result = real_request(NULL, arg);
        p->last_arg = arg;
        p->last_result = result;
        p->cache_valid = true;
    }
    lock_release();
    return result;
}

subject_t proxy_as_subject(proxy_t *p)
{
    subject_t s = { proxy_request, p };
    return s;
}

subject_t real_as_subject(void)
{
    subject_t s = { real_request, NULL };
    return s;
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static proxy_t proxy;
    subject_t subject = proxy_as_subject(&proxy);    /* clients cannot tell the difference */
    (void)subject.request(subject.ctx, 3u);
}
`,
    python: String.raw`
# Proxy in Python: same interface as the real object, adding locking, lazy init and caching
from __future__ import annotations

import threading
from abc import ABC, abstractmethod


# ---- Subject: the interface shared by the real object and the proxy ----
class Subject(ABC):
    @abstractmethod
    def request(self, arg: int) -> int: ...


# ---- Real subject: an expensive or shared resource ----
class RealSubject(Subject):
    def __init__(self) -> None:
        self.init_calls = 0
        self.request_calls = 0

    def init(self) -> None:
        self.init_calls += 1                # power up, configure... (expensive)

    def request(self, arg: int) -> int:
        self.request_calls += 1
        return arg * 2


# ---- Proxy: protection (locking) + virtual (lazy init) + caching ----
class Proxy(Subject):
    def __init__(self, real: RealSubject) -> None:
        self._real = real
        self._lock = threading.Lock()
        self._initialized = False
        self._cache: tuple[int, int] | None = None              # (arg, result)

    def request(self, arg: int) -> int:
        with self._lock:                                        # protection proxy
            if not self._initialized:                           # virtual (lazy) proxy
                self._real.init()
                self._initialized = True
            if self._cache is not None and self._cache[0] == arg:   # caching proxy
                return self._cache[1]
            result = self._real.request(arg)
            self._cache = (arg, result)
            return result


# ---- Example usage ----
if __name__ == "__main__":
    device = RealSubject()
    subject: Subject = Proxy(device)        # clients cannot tell the difference
    assert subject.request(3) == 6
    assert subject.request(3) == 6
    assert device.init_calls == 1 and device.request_calls == 1
`
  }
});
