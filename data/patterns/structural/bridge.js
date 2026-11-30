DP.registerPattern({
  id: 'bridge',
  name: 'Bridge',
  category: 'structural',
  aka: ['Handle/Body'],
  intent: 'Decouple an abstraction from its implementation so that the two can vary independently.',
  problem: 'There are two independent dimensions of variation: what a device does (a display, an EEPROM, a motor) and how it reaches the hardware (SPI, I²C, a simulator). Subclassing every combination explodes into SpiOledDisplay, I2cOledDisplay, SimOledDisplay and so on.',
  solution: 'Split the design into two hierarchies. The abstraction holds a reference to an implementor interface and forwards low-level work to it. New abstractions and new implementations can be added without touching each other.',
  applicability: [
    'You want to avoid a permanent binding between an abstraction and its implementation.',
    'Both abstractions and implementations should be extensible by subclassing.',
    'Changes in the implementation must not force clients to recompile or change.',
    'You see a class hierarchy multiplying because of two independent concerns.'
  ],
  participants: [
    ['Abstraction', 'High-level interface; holds a reference to an Implementor.'],
    ['RefinedAbstraction', 'Extends the abstraction.'],
    ['Implementor', 'Interface of primitive operations.'],
    ['ConcreteImplementor', 'A specific implementation, such as one bus or platform.']
  ],
  pros: [
    'Abstractions and implementations evolve independently.',
    'Implementation details are hidden from clients.',
    'The implementation can be chosen at runtime, at link time or at compile time.'
  ],
  cons: [
    'Adds indirection.',
    'You must identify the two dimensions up front.'
  ],
  related: ['adapter', 'abstract-factory', 'strategy'],
  keywords: ['hal', 'portability', 'two dimensions', 'platform', 'bus', 'simulator', 'pimpl', 'dependency injection', 'host testing'],
  embedded: {
    useCases: [
      {
        title: 'Hardware abstraction layers',
        text: 'An application-level `Display` (text or graphics) sits on a `DisplayBus` implementor (SPI, I²C or parallel), and each side grows on its own.'
      },
      {
        title: 'Portable drivers',
        text: 'One `Eeprom` driver works over any `I2cMaster` implementation, whether STM32, NXP or a Linux `/dev/i2c` userspace shim.'
      },
      {
        title: 'Host-based testing',
        text: 'Swap the hardware implementor for a simulated one that records register writes, so driver logic can be unit-tested on a PC.'
      }
    ],
    notes: [
      'When the implementation is fixed per build, make it a template parameter (`Display<SpiBus>`) for zero-cost static dispatch.',
      'Keep the implementor interface small and primitive (read, write, delay), and keep policy in the abstraction.'
    ]
  },
  cStyle: 'In C, the abstraction struct holds a pointer to an implementor ops table plus its context (`const bus_ops_t *bus; void *bus_ctx;`). Most portable C driver libraries, such as sensor drivers that take `read_reg`/`write_reg` callbacks, are written this way.',
  templates: {
    cpp: String.raw`
// Bridge - generic template (C++17)
#include <cstddef>
#include <cstdint>

// ---- Implementor: primitive operations (e.g. a bus) ----
class Implementor {
public:
    virtual ~Implementor() = default;
    virtual void writeBytes(const std::uint8_t* data, std::size_t len) = 0;
    virtual void readBytes(std::uint8_t* data, std::size_t len) = 0;
};

class ConcreteImplementorA final : public Implementor {     // e.g. SPI
public:
    void writeBytes(const std::uint8_t*, std::size_t) override { /* drive the hardware */ }
    void readBytes(std::uint8_t* d, std::size_t n) override { for (std::size_t i = 0; i < n; ++i) d[i] = 0; }
};

class ConcreteImplementorB final : public Implementor {     // e.g. simulator for tests
public:
    void writeBytes(const std::uint8_t*, std::size_t n) override { written_ += n; }
    void readBytes(std::uint8_t* d, std::size_t n) override { for (std::size_t i = 0; i < n; ++i) d[i] = 0xAA; }
    std::size_t written() const { return written_; }
private:
    std::size_t written_ = 0;
};

// ---- Abstraction: high-level behavior, delegates the "how" ----
class Abstraction {
public:
    explicit Abstraction(Implementor& impl) : impl_(impl) {}
    virtual ~Abstraction() = default;

    virtual void operation() {
        const std::uint8_t cmd[] = {0x01};
        impl_.writeBytes(cmd, sizeof cmd);
    }

protected:
    Implementor& impl_;
};

// ---- Refined abstraction: extends the high-level side independently ----
class RefinedAbstraction : public Abstraction {
public:
    using Abstraction::Abstraction;

    std::uint8_t readStatus() {
        const std::uint8_t cmd[] = {0x05};
        std::uint8_t status = 0;
        impl_.writeBytes(cmd, sizeof cmd);
        impl_.readBytes(&status, 1);
        return status;
    }
};

// ---- Variant: compile-time bridge (zero cost when the implementation is fixed per build) ----
template <typename Impl>
class StaticAbstraction {
public:
    explicit StaticAbstraction(Impl& impl) : impl_(impl) {}
    void operation() {
        const std::uint8_t cmd[] = {0x01};
        impl_.writeBytes(cmd, sizeof cmd);
    }
private:
    Impl& impl_;
};

// ---- Example usage ----
void exampleUsage() {
    ConcreteImplementorB sim;              // swap for the real bus on target
    RefinedAbstraction device(sim);
    device.operation();
    (void)device.readStatus();

    ConcreteImplementorA spi;
    StaticAbstraction<ConcreteImplementorA> fast(spi);
    fast.operation();
}
`,
    c: String.raw`
/* Bridge in C: the abstraction holds an implementor ops table plus its context */
#include <stddef.h>
#include <stdint.h>

/* ---- Implementor interface: primitive operations (e.g. a bus) ---- */
typedef struct {
    int (*write)(void *ctx, const uint8_t *data, size_t len);
    int (*read)(void *ctx, uint8_t *data, size_t len);
} bus_ops_t;

/* ---- Abstraction (e.g. a device driver) ---- */
typedef struct {
    const bus_ops_t *bus;      /* the bridge */
    void *bus_ctx;
    uint8_t address;
} device_t;

void device_init(device_t *dev, const bus_ops_t *bus, void *bus_ctx, uint8_t address)
{
    dev->bus = bus;
    dev->bus_ctx = bus_ctx;
    dev->address = address;
}

int device_read_status(device_t *dev, uint8_t *status)
{
    const uint8_t cmd[2] = { dev->address, 0x05u };
    int err = dev->bus->write(dev->bus_ctx, cmd, sizeof cmd);
    return err ? err : dev->bus->read(dev->bus_ctx, status, 1u);
}

/* ---- Concrete implementor: one per platform, or a simulator for tests ---- */
static int sim_write(void *ctx, const uint8_t *data, size_t len)
{
    (void)ctx; (void)data; (void)len;
    return 0;
}

static int sim_read(void *ctx, uint8_t *data, size_t len)
{
    (void)ctx;
    for (size_t i = 0; i < len; ++i) {
        data[i] = 0xAAu;
    }
    return 0;
}

const bus_ops_t sim_bus = { sim_write, sim_read };

void example_usage(void)
{
    device_t dev;
    uint8_t status = 0u;
    device_init(&dev, &sim_bus, NULL, 0x48u);
    (void)device_read_status(&dev, &status);
}
`,
    python: String.raw`
# Bridge in Python: the abstraction holds an implementor object and delegates the "how"
from __future__ import annotations

from abc import ABC, abstractmethod


# ---- Implementor: primitive operations (e.g. a bus) ----
class Implementor(ABC):
    @abstractmethod
    def write_bytes(self, data: bytes) -> None: ...

    @abstractmethod
    def read_bytes(self, n: int) -> bytes: ...


class ConcreteImplementorA(Implementor):            # e.g. SPI through spidev on Linux
    def write_bytes(self, data: bytes) -> None:
        pass                                        # drive the hardware

    def read_bytes(self, n: int) -> bytes:
        return bytes(n)


class ConcreteImplementorB(Implementor):            # e.g. simulator for tests
    def __init__(self) -> None:
        self.written = bytearray()

    def write_bytes(self, data: bytes) -> None:
        self.written += data

    def read_bytes(self, n: int) -> bytes:
        return bytes([0xAA]) * n


# ---- Abstraction: high-level behavior, delegates the "how" ----
class Abstraction:
    def __init__(self, impl: Implementor) -> None:
        self._impl = impl

    def operation(self) -> None:
        self._impl.write_bytes(b"\x01")


# ---- Refined abstraction: extends the high-level side independently ----
class RefinedAbstraction(Abstraction):
    def read_status(self) -> int:
        self._impl.write_bytes(b"\x05")
        return self._impl.read_bytes(1)[0]


# ---- Example usage ----
if __name__ == "__main__":
    sim = ConcreteImplementorB()                    # swap for the real bus on target
    device = RefinedAbstraction(sim)
    device.operation()
    assert device.read_status() == 0xAA
    assert sim.written == b"\x01\x05"

    RefinedAbstraction(ConcreteImplementorA()).operation()
`
  }
});
