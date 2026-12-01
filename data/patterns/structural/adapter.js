DP.registerPattern({
  id: 'adapter',
  name: 'Adapter',
  category: 'structural',
  aka: ['Wrapper'],
  intent: 'Convert the interface of a class into another interface that clients expect, so classes with incompatible interfaces can work together.',
  problem: 'You have a component that works but speaks the wrong interface: a vendor HAL with its own names and status codes, a legacy driver, a third-party library. Rewriting either side is costly or impossible.',
  solution: 'Write an adapter that implements the interface your code expects (the Target) and translates each call to the existing component (the Adaptee), converting arguments and mapping error codes. The object adapter holds the adaptee; the class adapter inherits from it.',
  applicability: [
    'You want to use an existing class whose interface does not match the one you need.',
    'You want a reusable class that cooperates with classes you do not control.',
    'You need to swap one vendor or library for another without touching application code.'
  ],
  participants: [
    ['Target', 'The interface the client uses.'],
    ['Adaptee', 'The existing interface that needs adapting.'],
    ['Adapter', 'Implements Target in terms of Adaptee.'],
    ['Client', 'Works with objects that implement Target.']
  ],
  pros: [
    'Reuses existing, proven code.',
    'Conversion logic is isolated in one class.',
    'Switching vendors means switching adapters.'
  ],
  cons: [
    'An extra layer of indirection.',
    'Adapting very different semantics, such as blocking vs. asynchronous, can leak through.'
  ],
  related: ['bridge', 'decorator', 'proxy', 'facade', 'hardware-proxy'],
  keywords: ['wrapper', 'hal', 'vendor sdk', 'legacy', 'interface mismatch', 'shim', 'glue', 'port'],
  embedded: {
    useCases: [
      {
        title: 'Wrapping a vendor HAL',
        text: 'Implement your own `ISpiBus` interface on top of STM32 HAL, the nRF SDK or ESP-IDF calls, so application code survives a change of MCU.'
      },
      {
        title: 'Unit and format conversion',
        text: 'Adapt a sensor that returns raw 12-bit counts to an interface that expects millivolts or degrees Celsius.'
      },
      {
        title: 'Legacy C modules',
        text: 'Wrap old C APIs (global functions returning ints) in a class that implements a modern interface, or adapt a blocking driver to a callback-based one.'
      }
    ],
    notes: [
      'Keep adapters thin and stateless where possible, and mark them `final` so the compiler can devirtualize calls.',
      'Map vendor status codes explicitly instead of passing vendor enums through your interface.'
    ]
  },
  cStyle: 'In C, an adapter is a set of functions that match your ops table and call the vendor API, for example `static int my_spi_xfer(...) { return HAL_SPI_TransmitReceive(...) == HAL_OK ? 0 : -EIO; }`, collected into a `const spi_ops_t`.',
  templates: {
    cpp: String.raw`
// Adapter - generic template (C++17)
#include <cstddef>
#include <cstdint>

// ---- Target: the interface your code expects ----
class Target {
public:
    virtual ~Target() = default;
    virtual bool request(const std::uint8_t* data, std::size_t len) = 0;   // true on success
};

// ---- Adaptee: existing code with an incompatible interface (e.g. a vendor HAL) ----
namespace vendor {
enum Status { STATUS_OK = 0, STATUS_BUSY = 1, STATUS_FAIL = 2 };

inline Status specificRequest(std::uint8_t* buf, std::uint16_t size, std::uint32_t timeoutMs) {
    (void)buf; (void)size; (void)timeoutMs;
    return STATUS_OK;
}
}  // namespace vendor

// ---- Object adapter: implements Target by delegating to the adaptee ----
class Adapter final : public Target {
public:
    explicit Adapter(std::uint32_t timeoutMs) : timeoutMs_(timeoutMs) {}

    bool request(const std::uint8_t* data, std::size_t len) override {
        if (len > 0xFFFFu) return false;                          // convert arguments
        vendor::Status s = vendor::specificRequest(
            const_cast<std::uint8_t*>(data),                      // vendor API is not const-correct
            static_cast<std::uint16_t>(len), timeoutMs_);
        return s == vendor::STATUS_OK;                            // map error codes
    }

private:
    std::uint32_t timeoutMs_;
};

// ---- Client: knows only Target ----
class Client {
public:
    explicit Client(Target& target) : target_(target) {}
    bool send() {
        const std::uint8_t msg[] = {0x01, 0x02, 0x03};
        return target_.request(msg, sizeof msg);
    }
private:
    Target& target_;
};

// ---- Example usage ----
void exampleUsage() {
    Adapter adapter(100);
    Client client(adapter);
    (void)client.send();
}
`,
    c: String.raw`
/* Adapter in C: your interface implemented on top of a vendor API */
#include <stddef.h>
#include <stdint.h>

/* ---- Target interface (yours) ---- */
typedef struct {
    int (*write)(void *ctx, const uint8_t *data, size_t len);   /* 0 = ok, < 0 = error */
    void *ctx;
} target_t;

/* ---- Adaptee (vendor code you cannot change) ---- */
typedef enum { VENDOR_OK = 0, VENDOR_BUSY, VENDOR_ERROR } vendor_status_t;
typedef struct { int instance; } vendor_handle_t;

static vendor_status_t vendor_transmit(vendor_handle_t *h, uint8_t *buf, uint16_t size, uint32_t timeout)
{
    (void)h; (void)buf; (void)size; (void)timeout;
    return VENDOR_OK;
}

/* ---- Adapter ---- */
typedef struct {
    vendor_handle_t *handle;
    uint32_t timeout_ms;
} adapter_ctx_t;

static int adapter_write(void *ctx, const uint8_t *data, size_t len)
{
    adapter_ctx_t *a = (adapter_ctx_t *)ctx;

    if (len > UINT16_MAX) {
        return -2;                                     /* argument conversion */
    }
    switch (vendor_transmit(a->handle, (uint8_t *)data, (uint16_t)len, a->timeout_ms)) {
    case VENDOR_OK:   return 0;                        /* error-code mapping */
    case VENDOR_BUSY: return -1;
    default:          return -3;
    }
}

target_t adapter_create(adapter_ctx_t *ctx)
{
    target_t t = { adapter_write, ctx };
    return t;
}

/* ---- Client: only knows target_t ---- */
int client_send(const target_t *t)
{
    static const uint8_t msg[] = { 0x01, 0x02, 0x03 };
    return t->write(t->ctx, msg, sizeof msg);
}
`,
    python: String.raw`
# Adapter in Python: wrap a vendor API so it implements the interface your code expects
from __future__ import annotations

from abc import ABC, abstractmethod


# ---- Target: the interface your code expects ----
class Target(ABC):
    @abstractmethod
    def request(self, data: bytes) -> bool:
        """Send data; return True on success."""


# ---- Adaptee: existing code with an incompatible interface (e.g. a vendor driver) ----
class VendorDriver:
    STATUS_OK = 0
    STATUS_BUSY = 1
    STATUS_FAIL = 2

    def specific_request(self, buf: list[int], size: int, timeout_ms: int) -> int:
        return self.STATUS_OK if size == len(buf) and timeout_ms > 0 else self.STATUS_FAIL


# ---- Object adapter: implements Target by delegating to the adaptee ----
class Adapter(Target):
    def __init__(self, adaptee: VendorDriver, timeout_ms: int) -> None:
        self._adaptee = adaptee
        self._timeout_ms = timeout_ms

    def request(self, data: bytes) -> bool:
        if len(data) > 0xFFFF:                                    # convert arguments
            return False
        status = self._adaptee.specific_request(list(data), len(data), self._timeout_ms)
        return status == VendorDriver.STATUS_OK                   # map error codes


# ---- Client: knows only Target ----
class Client:
    def __init__(self, target: Target) -> None:
        self._target = target

    def send(self) -> bool:
        return self._target.request(bytes([0x01, 0x02, 0x03]))


# ---- Example usage ----
if __name__ == "__main__":
    client = Client(Adapter(VendorDriver(), timeout_ms=100))
    assert client.send()
`
  }
});
