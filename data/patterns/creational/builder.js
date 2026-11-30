DP.registerPattern({
  id: 'builder',
  name: 'Builder',
  category: 'creational',
  aka: [],
  intent: 'Separate the construction of a complex object from its representation, so that the same construction process can create different representations.',
  problem: 'An object needs many parameters, several of them optional, or has to be assembled in a strict order: a protocol frame with optional headers and a trailing checksum, or a peripheral configuration with a dozen fields. Telescoping constructors and 12-argument init functions are unreadable, easy to call wrong, and let half-configured objects escape.',
  solution: 'Move construction into a builder with one method per step or part. A Director (or the client) calls the steps in order and then asks the builder for the result. Different builders can turn the same steps into different representations, and the builder can validate everything before handing the product out.',
  applicability: [
    'The algorithm for creating an object should be independent of its parts and how they are assembled.',
    'The same construction steps must produce different representations.',
    'An object has many optional parameters or must be built step by step.',
    'You want to validate a configuration once, before it is used.'
  ],
  participants: [
    ['Builder', 'Interface with one operation per construction step.'],
    ['ConcreteBuilder', 'Implements the steps for one representation and returns the result.'],
    ['Director', 'Calls the builder steps in the right order.'],
    ['Product', 'The complex object being built.']
  ],
  pros: [
    'Readable, self-documenting construction.',
    'Validation and defaults live in one place.',
    'The same steps can produce different outputs (a binary frame, its size, a debug dump).'
  ],
  cons: [
    'More code than a plain constructor.',
    'The builder must be kept in sync with the product.'
  ],
  related: ['abstract-factory', 'composite', 'prototype'],
  keywords: ['fluent', 'configuration', 'frame', 'packet', 'step by step', 'init struct', 'named parameters'],
  embedded: {
    useCases: [
      {
        title: 'Protocol frames',
        text: 'Build a CAN, Modbus or BLE advertising packet step by step (header, payload, checksum). The builder computes length fields and the CRC so callers cannot forget them, and a second builder can compute the frame size first.'
      },
      {
        title: 'Peripheral configuration',
        text: 'A `UartConfigBuilder` with safe defaults (`.baud(115200).parity(None).stopBits(1)`) replaces long init calls. The result is validated once and then written to the registers.'
      },
      {
        title: 'Tables built at startup or compile time',
        text: 'Scheduler tables, menu trees or register init sequences are assembled by a Director, with one ConcreteBuilder targeting a RAM table and another generating a flash image or a test dump.'
      }
    ],
    notes: [
      'Make builder methods `constexpr` and the configuration can be built at compile time and placed in flash, with a `static_assert` on its validity.',
      'Write into a caller-provided buffer instead of allocating; return an error from `build()` instead of throwing.'
    ]
  },
  cStyle: 'In C, a builder is a context struct plus `builder_set_xxx(&b, ...)` functions and a final `builder_build(&b, &out)` that validates and returns an error code. For simple configurations, designated initializers (`.baud = 115200`) do most of the job.',
  templates: {
    cpp: String.raw`
// Builder - generic template (C++17, no heap)
#include <cstddef>
#include <cstdint>

// ---- Builder interface: one method per construction step ----
class Builder {
public:
    virtual ~Builder() = default;
    virtual void reset() = 0;
    virtual void buildPartA(std::uint8_t value) = 0;
    virtual void buildPartB(const std::uint8_t* data, std::size_t len) = 0;
    virtual void buildPartC() = 0;
};

// ---- Director: knows the ORDER of the steps, not the representation ----
class Director {
public:
    void construct(Builder& builder, const std::uint8_t* data, std::size_t len) {
        builder.reset();
        builder.buildPartA(0x01);          // e.g. header
        builder.buildPartB(data, len);     // e.g. payload
        builder.buildPartC();              // e.g. checksum
    }
};

// ---- Concrete builder 1: produces a binary representation ----
class BinaryBuilder final : public Builder {
public:
    void reset() override { size_ = 0; }
    void buildPartA(std::uint8_t value) override { put(value); }
    void buildPartB(const std::uint8_t* data, std::size_t len) override {
        for (std::size_t i = 0; i < len; ++i) put(data[i]);
    }
    void buildPartC() override { put(checksum()); }

    const std::uint8_t* result() const { return buffer_; }
    std::size_t size() const { return size_; }

private:
    void put(std::uint8_t b) { if (size_ < sizeof buffer_) buffer_[size_++] = b; }
    std::uint8_t checksum() const {
        std::uint8_t sum = 0;
        for (std::size_t i = 0; i < size_; ++i) sum = static_cast<std::uint8_t>(sum + buffer_[i]);
        return sum;
    }

    std::uint8_t buffer_[64] = {};
    std::size_t size_ = 0;
};

// ---- Concrete builder 2: same steps, different representation ----
class SizeBuilder final : public Builder {      // e.g. compute the frame length first
public:
    void reset() override { size_ = 0; }
    void buildPartA(std::uint8_t) override { size_ += 1; }
    void buildPartB(const std::uint8_t*, std::size_t len) override { size_ += len; }
    void buildPartC() override { size_ += 1; }
    std::size_t result() const { return size_; }
private:
    std::size_t size_ = 0;
};

// ---- Variant: fluent builder for configuration objects ----
struct Config {
    std::uint32_t speed = 0;
    std::uint8_t mode = 0;
    bool enabled = false;
};

class ConfigBuilder {
public:
    constexpr ConfigBuilder& speed(std::uint32_t v) { cfg_.speed = v; return *this; }
    constexpr ConfigBuilder& mode(std::uint8_t v) { cfg_.mode = v; return *this; }
    constexpr ConfigBuilder& enabled(bool v = true) { cfg_.enabled = v; return *this; }
    constexpr bool valid() const { return cfg_.speed != 0 && cfg_.mode < 4; }
    constexpr Config build() const { return cfg_; }
private:
    Config cfg_{};
};

// ---- Example usage ----
// Built at compile time and placed in read-only memory:
constexpr Config kConfig = ConfigBuilder{}.speed(115200).mode(3).enabled().build();
static_assert(kConfig.speed == 115200, "configuration is built at compile time");

void exampleUsage() {
    const std::uint8_t payload[] = {0xDE, 0xAD};
    Director director;

    SizeBuilder sizer;
    director.construct(sizer, payload, sizeof payload);   // sizer.result() == 4

    BinaryBuilder frame;
    director.construct(frame, payload, sizeof payload);   // frame.result(), frame.size()
}
`,
    c: String.raw`
/* Builder in C: the builder "interface" is an ops table; a director drives the steps */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Builder interface: one function per construction step ---- */
typedef struct {
    void (*reset)(void *self);
    void (*part_a)(void *self, uint8_t value);
    void (*part_b)(void *self, const uint8_t *data, size_t len);
    void (*part_c)(void *self);
} builder_ops_t;

/* ---- Director: knows the ORDER of the steps, not the representation ---- */
void director_construct(const builder_ops_t *ops, void *builder, const uint8_t *data, size_t len)
{
    ops->reset(builder);
    ops->part_a(builder, 0x01u);          /* e.g. header */
    ops->part_b(builder, data, len);      /* e.g. payload */
    ops->part_c(builder);                 /* e.g. checksum */
}

/* ---- Concrete builder 1: produces a binary frame ---- */
typedef struct {
    uint8_t buffer[64];
    size_t size;
} frame_builder_t;

static void frame_put(frame_builder_t *f, uint8_t b)
{
    if (f->size < sizeof f->buffer) {
        f->buffer[f->size++] = b;
    }
}

static void frame_reset(void *self) { ((frame_builder_t *)self)->size = 0u; }
static void frame_part_a(void *self, uint8_t value) { frame_put((frame_builder_t *)self, value); }

static void frame_part_b(void *self, const uint8_t *data, size_t len)
{
    for (size_t i = 0; i < len; ++i) {
        frame_put((frame_builder_t *)self, data[i]);
    }
}

static void frame_part_c(void *self)
{
    frame_builder_t *f = (frame_builder_t *)self;
    uint8_t sum = 0u;
    for (size_t i = 0; i < f->size; ++i) {
        sum = (uint8_t)(sum + f->buffer[i]);
    }
    frame_put(f, sum);
}

const builder_ops_t frame_builder_ops = { frame_reset, frame_part_a, frame_part_b, frame_part_c };

/* ---- Concrete builder 2: same steps, different representation (just the size) ---- */
typedef struct {
    size_t size;
} size_builder_t;

static void size_reset(void *self) { ((size_builder_t *)self)->size = 0u; }
static void size_part_a(void *self, uint8_t value) { (void)value; ((size_builder_t *)self)->size += 1u; }
static void size_part_b(void *self, const uint8_t *data, size_t len) { (void)data; ((size_builder_t *)self)->size += len; }
static void size_part_c(void *self) { ((size_builder_t *)self)->size += 1u; }

const builder_ops_t size_builder_ops = { size_reset, size_part_a, size_part_b, size_part_c };

/* ---- Variant: configuration builder with defaults and one validation point ---- */
typedef struct {
    uint32_t speed;
    uint8_t mode;
    bool enabled;
} config_t;

typedef struct {
    config_t cfg;
} config_builder_t;

void config_builder_init(config_builder_t *b)
{
    const config_t defaults = { .speed = 9600u, .mode = 0u, .enabled = false };
    b->cfg = defaults;
}

void config_set_speed(config_builder_t *b, uint32_t speed) { b->cfg.speed = speed; }
void config_set_mode(config_builder_t *b, uint8_t mode) { b->cfg.mode = mode; }
void config_set_enabled(config_builder_t *b, bool on) { b->cfg.enabled = on; }

int config_build(const config_builder_t *b, config_t *out)    /* 0 = ok */
{
    if (b->cfg.speed == 0u || b->cfg.mode > 3u) {
        return -1;                        /* validate once, before the config escapes */
    }
    *out = b->cfg;
    return 0;
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static const uint8_t payload[] = { 0xDEu, 0xADu };
    frame_builder_t frame;
    size_builder_t sizer;
    config_builder_t cb;
    config_t cfg;

    director_construct(&size_builder_ops, &sizer, payload, sizeof payload);   /* sizer.size == 4 */
    director_construct(&frame_builder_ops, &frame, payload, sizeof payload);  /* frame.buffer ready */

    config_builder_init(&cb);
    config_set_speed(&cb, 115200u);
    config_set_mode(&cb, 3u);
    config_set_enabled(&cb, true);
    (void)config_build(&cb, &cfg);
}
`,
    python: String.raw`
# Builder in Python: a director drives step methods; a fluent builder validates a config
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, replace


# ---- Builder interface: one method per construction step ----
class Builder(ABC):
    @abstractmethod
    def reset(self) -> None: ...

    @abstractmethod
    def build_part_a(self, value: int) -> None: ...

    @abstractmethod
    def build_part_b(self, data: bytes) -> None: ...

    @abstractmethod
    def build_part_c(self) -> None: ...


# ---- Director: knows the ORDER of the steps, not the representation ----
class Director:
    def construct(self, builder: Builder, data: bytes) -> None:
        builder.reset()
        builder.build_part_a(0x01)      # e.g. header
        builder.build_part_b(data)      # e.g. payload
        builder.build_part_c()          # e.g. checksum


# ---- Concrete builder 1: produces a binary representation ----
class BinaryBuilder(Builder):
    def __init__(self) -> None:
        self._buffer = bytearray()

    def reset(self) -> None:
        self._buffer = bytearray()

    def build_part_a(self, value: int) -> None:
        self._buffer.append(value & 0xFF)

    def build_part_b(self, data: bytes) -> None:
        self._buffer += data

    def build_part_c(self) -> None:
        self._buffer.append(sum(self._buffer) & 0xFF)

    def result(self) -> bytes:
        return bytes(self._buffer)


# ---- Concrete builder 2: same steps, different representation ----
class SizeBuilder(Builder):             # e.g. compute the frame length first
    def __init__(self) -> None:
        self.size = 0

    def reset(self) -> None:
        self.size = 0

    def build_part_a(self, value: int) -> None:
        self.size += 1

    def build_part_b(self, data: bytes) -> None:
        self.size += len(data)

    def build_part_c(self) -> None:
        self.size += 1


# ---- Variant: fluent builder for configuration objects ----
@dataclass(frozen=True)
class Config:
    speed: int = 0
    mode: int = 0
    enabled: bool = False


class ConfigBuilder:
    def __init__(self) -> None:
        self._cfg = Config()

    def speed(self, value: int) -> ConfigBuilder:
        self._cfg = replace(self._cfg, speed=value)
        return self

    def mode(self, value: int) -> ConfigBuilder:
        self._cfg = replace(self._cfg, mode=value)
        return self

    def enabled(self, value: bool = True) -> ConfigBuilder:
        self._cfg = replace(self._cfg, enabled=value)
        return self

    def build(self) -> Config:
        if self._cfg.speed == 0 or not 0 <= self._cfg.mode < 4:
            raise ValueError(f"invalid configuration: {self._cfg}")
        return self._cfg


# ---- Example usage ----
if __name__ == "__main__":
    payload = b"\xde\xad"
    director = Director()

    sizer = SizeBuilder()
    director.construct(sizer, payload)
    assert sizer.size == 4

    frame = BinaryBuilder()
    director.construct(frame, payload)
    assert frame.result() == bytes([0x01, 0xDE, 0xAD, 0x8C])   # header, payload, checksum

    config = ConfigBuilder().speed(115200).mode(3).enabled().build()
    assert config == Config(speed=115200, mode=3, enabled=True)
`
  }
});
